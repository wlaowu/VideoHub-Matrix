import { useEffect, useId, useRef, useState } from 'react';
import { ListFilter, Minus, Plus, SlidersHorizontal } from 'lucide-react';
import type { CoverBadgePolicy, PublicationSettings } from '../../../../contracts/publication-copy';
import type { PublisherSnapshot, ServiceSettings } from '../../../../contracts/publisher';
import { automationChannelSchema } from '../../../../contracts/resource-automation';
import { publicationCopy } from '../api/publication-copy';
import { publisherError } from '../api/publisher';
import { resourceAutomation } from '../api/resource-automation';
import {
  channelAudience,
  channelBadgeLabel,
  channelBadgePolicies,
  channelCopyProfile,
  channelGenre,
  channelPublicationPolicy,
  channelPrefixes,
  channelStrategy,
  channelVisibility,
} from '../domain/channel-strategy';
import { useDraftRegistration } from '../hooks/useDraftNavigation';
import type { PublisherState } from '../hooks/usePublisher';
import { useTransientMessage } from '../hooks/useTransientMessage';
import { Button, ConfirmationDialog, Input, Notice, SelectControl } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';
import { ChannelBadgeText } from './ChannelBadgeText';

type Channel = ServiceSettings['channels'][number];
type Strategy = ReturnType<typeof channelStrategy>;
type Draft = Pick<Strategy, 'theater' | 'audience' | 'visibility' | 'genre'> & {
  target: string;
  hot: string;
  min: string;
  max: string;
  prefix: string;
  coverBadgePolicy: CoverBadgePolicy;
  custom: boolean;
};

function readDraft(
  snapshot: PublisherSnapshot,
  profiles: PublicationSettings | null,
  channel?: Channel,
): Draft {
  const strategy = channelStrategy(snapshot, channel?.id);
  const { prefix, badge } = channelPublicationPolicy(profiles, strategy.theater, channel?.id ?? '');
  return {
    theater: strategy.theater,
    audience: strategy.audience,
    visibility: strategy.visibility,
    genre: strategy.genre,
    target: String(strategy.target),
    hot: String(strategy.selection.hot_percent),
    min:
      strategy.selection.min_duration_seconds == null
        ? ''
        : String(strategy.selection.min_duration_seconds / 60),
    max:
      strategy.selection.max_duration_seconds == null
        ? ''
        : String(strategy.selection.max_duration_seconds / 60),
    prefix,
    coverBadgePolicy: badge,
    custom: !!prefix && !channelPrefixes[strategy.theater].includes(prefix),
  };
}

function Stepper({
  label,
  value,
  min,
  max,
  step = 1,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  step?: number;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const number = Number(value);
  const adjust = (direction: number) =>
    onChange(String(value ? Math.min(max, Math.max(min, number + direction * step)) : min));
  return (
    <div className="channel-rule-field">
      <label htmlFor={id}>{label}</label>
      <div className="vb-tray channel-stepper">
        <PrimitiveButton
          type="button"
          variant="ghost"
          size="none"
          aria-label={`减少${label}`}
          disabled={!value || number <= min}
          onClick={() => adjust(-1)}
        >
          <Minus size={14} aria-hidden="true" />
        </PrimitiveButton>
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
        <PrimitiveButton
          type="button"
          variant="ghost"
          size="none"
          aria-label={`增加${label}`}
          disabled={!!value && number >= max}
          onClick={() => adjust(1)}
        >
          <Plus size={14} aria-hidden="true" />
        </PrimitiveButton>
      </div>
    </div>
  );
}

function numberIn(value: string, min: number, max: number) {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}

export function ChannelStrategy({
  snapshot,
  state,
  channel,
  connected,
  locked,
  lockReason,
}: {
  snapshot: PublisherSnapshot;
  state: PublisherState;
  channel?: Channel;
  connected: boolean;
  locked: boolean;
  lockReason: boolean;
}) {
  const youtube = snapshot.account.workspace_provider === 'youtube';
  const [profiles, setProfiles] = useState<PublicationSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const [readError, setReadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useTransientMessage();
  const [confirm, setConfirm] = useState<{
    count: number;
    resolve: (value: boolean) => void;
  } | null>(null);
  const currentConfirm = useRef<typeof confirm>(null);
  const [saving, setSaving] = useState(false);
  const initialConfig = useRef(snapshot.automation?.config);
  const scope = snapshot.account.session_scope;
  useEffect(() => {
    if (!channel?.id) return;
    let active = true;
    setReadError('');
    void publicationCopy({ kind: 'read' }).then(
      (reply) => {
        if (active) setProfiles(reply.settings);
      },
      (cause: unknown) => {
        if (active) setReadError(publisherError(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [scope, channel?.id, readAttempt]);
  useEffect(() => () => currentConfirm.current?.resolve(false), []);
  const saved = readDraft(snapshot, profiles, channel);
  const value = draft ?? saved;
  const dirty = draft !== null && JSON.stringify(value) !== JSON.stringify(saved);
  const requiresSetup =
    youtube && !!channel && snapshot.settings?.channel_theater?.channel_id !== channel.id;
  const prefix = value.prefix.trim();
  const customInvalid =
    value.custom &&
    (!prefix ||
      Array.from(prefix).length > 15 ||
      /[\r\n<>#＃{}\p{Cc}]/u.test(value.prefix) ||
      (value.theater === 'en' && (!/^[\x20-\x7e]+$/.test(prefix) || !/[a-z]/i.test(prefix))));
  const durationValid =
    (!value.min || numberIn(value.min, 1, 1440)) && (!value.max || numberIn(value.max, 1, 1440));
  const wrongOrder = !!value.min && !!value.max && Number(value.min) > Number(value.max);
  const maxBelowFloor = youtube && !!value.max && Number(value.max) <= 40;
  const valid =
    !customInvalid &&
    durationValid &&
    !wrongOrder &&
    !maxBelowFloor &&
    numberIn(value.target, 1, 50) &&
    numberIn(value.hot, 0, 100);
  const change = (edit: Partial<Draft>) => {
    if (!draft) initialConfig.current = snapshot.automation?.config;
    setDraft({ ...value, ...edit });
    setError('');
  };
  const discard = () => {
    setDraft(null);
    setError('');
  };
  const closeConfirm = (allow: boolean) => {
    currentConfirm.current?.resolve(allow);
    currentConfirm.current = null;
    setConfirm(null);
  };
  const save = async () => {
    if (!channel || !profiles || !valid || locked || !connected || saving || currentConfirm.current)
      return false;
    if (!dirty && !requiresSetup) return true;
    const count =
      value.theater === saved.theater
        ? 0
        : snapshot.jobs.filter(
            (job) =>
              !job.demo &&
              !job.archived &&
              !job.youtube_id &&
              job.state !== 'done' &&
              (job.theater ?? 'zh') !== value.theater,
          ).length;
    if (
      count &&
      !(await new Promise<boolean>((resolve) => {
        currentConfirm.current = { count, resolve };
        setConfirm(currentConfirm.current);
      }))
    )
      return false;

    const { id } = channel;
    const ownProfile = channelPublicationPolicy(profiles, value.theater, id);
    const expected = draft ? initialConfig.current : snapshot.automation?.config;
    if (!scope || !expected) {
      setError('频道配置尚未加载，请刷新后重试。');
      return false;
    }
    setSaving(true);
    setError('');
    const result = await state.perform(
      async () => {
        const reply = await resourceAutomation({
          kind: 'save_strategy',
          scope,
          expected,
          revision: ownProfile.revision,
          profile: channelCopyProfile(prefix, youtube ? value.coverBadgePolicy : undefined),
          config: {
            selection_defaults: {
              hot_percent: Number(value.hot),
              min_duration_seconds: value.min ? Number(value.min) * 60 : null,
              max_duration_seconds: value.max ? Number(value.max) * 60 : null,
            },
            channels: [
              {
                theater: value.theater,
                account_id: channel.account_id,
                account_label: channel.account_label,
                application_id: '',
                channel_id: id,
                channel_name: channel.name,
                target: Number(value.target),
                genre: value.genre,
                visibility: value.visibility,
                audience: value.audience,
              },
            ],
          },
        });
        if (!reply.publication_settings) throw new Error('未收到频道配置，请重新读取。');
        return reply.publication_settings;
      },
      setError,
      scope,
    );
    setSaving(false);
    if (result.ok) {
      setProfiles(result.value);
      setDraft(null);
      setNotice('频道配置已保存。');
    }
    return result.ok;
  };
  useDraftRegistration(dirty, save, discard);
  const prefixSelection = value.custom ? 'custom' : value.prefix || 'none';
  const disabled = !channel || locked || saving || !!confirm || !profiles;
  const targetFields = (
    <>
      <Stepper
        label="每日目标"
        value={value.target}
        min={1}
        max={50}
        onChange={(target) => change({ target })}
      />
      <p className="channel-rule-hint">按北京时间（UTC+8）统计当日自动批次目标条数</p>
      <div className="channel-rule-field">
        <label htmlFor="channel-visibility">默认可见性</label>
        <SelectControl
          id="channel-visibility"
          disabled={disabled}
          value={value.visibility}
          onValueChange={(raw) => {
            const visibility = automationChannelSchema.shape.visibility.safeParse(raw);
            if (visibility.success) change({ visibility: visibility.data });
          }}
        >
          {Object.entries(channelVisibility).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </SelectControl>
      </div>
    </>
  );
  return (
    <form
      className="channel-strategy"
      noValidate
      onInvalidCapture={(event) => event.preventDefault()}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {lockReason && (
        <Notice tone="warning">
          当前有正在执行或待结束的自动批次，请先在资源库结束本批后再修改频道策略。
        </Notice>
      )}
      {!channel && <p className="channel-strategy-notice">请先完成上方频道绑定</p>}
      {channel && !connected && <Notice>重新授权原频道后即可保存配置。</Notice>}
      {readError && (
        <Notice tone="error">
          {readError} <Button onClick={() => setReadAttempt(readAttempt + 1)}>重试读取</Button>
        </Notice>
      )}
      <div className="channel-strategy-grid">
        <div className="vb-tray">
          <fieldset
            className="channel-rule-card"
            disabled={disabled}
            aria-labelledby="publish-rules"
          >
            <div className="channel-rule-title">
              <SlidersHorizontal size={16} aria-hidden="true" />
              <h2 id="publish-rules">发布策略</h2>
            </div>
            <div className="channel-rule-field">
              <label htmlFor="channel-theater">内容剧场</label>
              <SelectControl
                id="channel-theater"
                disabled={disabled}
                value={value.theater}
                onValueChange={(theater) => {
                  if (theater !== 'en' && theater !== 'zh') return;
                  const next = channelPublicationPolicy(profiles, theater, channel?.id ?? '');
                  change({
                    theater,
                    prefix: next.prefix,
                    coverBadgePolicy: next.badge,
                    custom: !!next.prefix && !channelPrefixes[theater].includes(next.prefix),
                  });
                }}
              >
                <option value="zh">中文剧场（統一繁體輸出）</option>
                <option value="en">英文剧场（English Output）</option>
              </SelectControl>
            </div>
            <div className="channel-rule-field">
              <label htmlFor="channel-prefix">标题前缀</label>
              <SelectControl
                id="channel-prefix"
                translate="no"
                popupClassName="channel-prefix-options"
                disabled={disabled}
                value={prefixSelection}
                onValueChange={(next) =>
                  change({
                    prefix: next === 'none' || next === 'custom' ? '' : next,
                    custom: next === 'custom',
                  })
                }
              >
                {channelPrefixes[value.theater].map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
                <option value="none">不加前缀</option>
                <option value="custom">自定义前缀…</option>
              </SelectControl>
              {value.custom && (
                <Input
                  aria-label="自定义前缀"
                  aria-invalid={customInvalid}
                  spellCheck={false}
                  value={value.prefix}
                  onChange={(event) => change({ prefix: event.target.value })}
                  placeholder="1–15 字"
                />
              )}
              {customInvalid && (
                <p className="error">请输入有效的 1–15 字前缀。英文剧场使用英文字符。</p>
              )}
            </div>
            {youtube && (
              <div className="channel-rule-field">
                <label htmlFor="channel-cover-badge">封面左上角标</label>
                <SelectControl
                  id="channel-cover-badge"
                  translate="no"
                  renderLabel={(label) => <ChannelBadgeText label={label} />}
                  popupClassName="channel-badge-options"
                  disabled={disabled}
                  value={value.coverBadgePolicy}
                  onValueChange={(raw) => {
                    const options: CoverBadgePolicy[] = channelBadgePolicies[value.theater];
                    const policy = options.find((option) => option === raw);
                    if (policy) change({ coverBadgePolicy: policy });
                  }}
                >
                  {channelBadgePolicies[value.theater].map((policy) => (
                    <option key={policy} value={policy}>
                      {channelBadgeLabel(value.theater, policy)}
                    </option>
                  ))}
                </SelectControl>
              </div>
            )}
            {targetFields}
            <div className="channel-rule-field">
              <label htmlFor="channel-audience">儿童内容</label>
              <SelectControl
                id="channel-audience"
                disabled={disabled}
                value={value.audience}
                onValueChange={(audience) => {
                  if (audience === 'general' || audience === 'kids') change({ audience });
                }}
              >
                {Object.entries(channelAudience).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </SelectControl>
            </div>
            {youtube && (
              <p className="channel-rule-hint">
                在手动与自动任务中统一使用频道前缀、角标和四层简介。
                {value.theater === 'en' &&
                  /FULL (MOVIE|DRAMA)|COMPLETE SERIES/i.test(value.prefix) &&
                  '解说片源也会添加此前缀，建议选择「不加前缀」。'}
              </p>
            )}
          </fieldset>
        </div>
        <div className="vb-tray">
          <fieldset
            className="channel-rule-card"
            disabled={disabled}
            aria-labelledby="selection-rules"
          >
            <div className="channel-rule-title">
              <ListFilter size={16} aria-hidden="true" />
              <h2 id="selection-rules">自动选片规则</h2>
            </div>
            <div className="channel-rule-field">
              <label htmlFor="channel-genre">内容类型</label>
              <SelectControl
                id="channel-genre"
                disabled={disabled}
                value={value.genre ?? 'all'}
                onValueChange={(raw) => {
                  const genre = automationChannelSchema.shape.genre.safeParse(
                    raw === 'all' ? null : raw,
                  );
                  if (genre.success) change({ genre: genre.data });
                }}
              >
                {Object.entries(channelGenre).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </SelectControl>
            </div>
            <Stepper
              label="热度比例"
              value={value.hot}
              min={0}
              max={100}
              step={5}
              onChange={(hot) => change({ hot })}
            />
            <p className="channel-rule-hint" aria-live="polite">
              {numberIn(value.hot, 0, 100)
                ? `新片 ${100 - Number(value.hot)}% · 合计 100%`
                : '热度比例须为 0–100 的整数'}
            </p>
            <Stepper
              label="最短时长（分钟）"
              value={value.min}
              min={1}
              max={1440}
              placeholder={youtube ? '继承资源库底线' : '留空不限'}
              onChange={(min) => change({ min })}
            />
            <Stepper
              label="最长时长（分钟）"
              value={value.max}
              min={1}
              max={1440}
              placeholder="留空不限"
              onChange={(max) => change({ max })}
            />
            <p
              className={
                wrongOrder || !durationValid || maxBelowFloor ? 'error' : 'channel-rule-hint'
              }
            >
              {wrongOrder
                ? '最长时长不能小于最短时长。'
                : !durationValid
                  ? '请输入 1–1440 的整分钟数。'
                  : maxBelowFloor
                    ? '最长时长必须大于 40 分钟，或留空。'
                    : youtube
                      ? '资源库仅收录大于 40 分钟的视频。最短时长低于底线时，仍按资源库底线选片。'
                      : '留空不限'}
            </p>
          </fieldset>
        </div>
      </div>
      {error && (
        <Notice tone="error">
          {error}{' '}
          <Button
            onClick={() => {
              setError('');
              setReadAttempt(readAttempt + 1);
            }}
          >
            重新读取已保存配置
          </Button>
        </Notice>
      )}
      <div className="channel-rule-footer">
        <span role="status" aria-live="polite">
          {notice || (dirty ? '配置有未保存的修改' : '')}
        </span>
        <Button variant="ghost" disabled={!dirty || saving || !!confirm} onClick={discard}>
          放弃更改
        </Button>
        <Button
          type="submit"
          variant="primary"
          busy={saving}
          disabled={disabled || (!dirty && !requiresSetup) || !valid || !connected}
        >
          保存频道配置
        </Button>
      </div>
      {confirm && (
        <ConfirmationDialog
          title="切换内容剧场？"
          busy={false}
          cancel={() => closeConfirm(false)}
          confirm={() => closeConfirm(true)}
          confirmLabel="继续切换"
        >
          <p>
            当前工作台有 {confirm.count}{' '}
            条未发布的原剧场任务。切换后新选片将按新剧场生成，原有未发布任务需切回原剧场或删除重建。
          </p>
        </ConfirmationDialog>
      )}
    </form>
  );
}
