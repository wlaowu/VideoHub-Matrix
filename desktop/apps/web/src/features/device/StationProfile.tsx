import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import {
  canRename,
  stationLabel,
  stationName,
  type DeviceView,
  type SaveProfile,
} from '../../api/device';
import { Button, TextField } from '../../components/ui';

type Props = { snapshot: DeviceView; busy: boolean; profile: SaveProfile };
const invalid = '请输入 1–80 个字符，不能全为空白或包含不可见的控制字符。';
const source = { AUTO: '自动生成', USER: '本机设置', ADMIN: '管理员设置' };

function AutoApply({ at }: { at: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.ceil((Date.parse(at) - now) / 1000);
  return (
    <span className="station-name-note">
      {seconds > 0 ? `${seconds} 秒后自动申请，编辑时暂停。` : '正在核对申请状态…'}
    </span>
  );
}

export function InitialName({ snapshot: v, busy, profile }: Props) {
  const [name, setName] = useState(stationLabel(v));
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const valid = stationName.safeParse(name).success;
  const rejected =
    name.trim() === stationLabel(v) &&
    (v.profileStatus === 'TAKEN' || v.profileStatus === 'INVALID_PROFILE');
  async function pause() {
    if (v.autoApplyAt && !busy) setError(await profile({ type: 'edit' }));
  }
  return (
    <form
      className="station-initial-name"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !valid || rejected) return;
        setSubmitting(true);
        setError(await profile({ type: 'apply', displayName: name.trim() }));
        setSubmitting(false);
      }}
    >
      <TextField
        label="工作站别名"
        value={name}
        required
        readOnly={submitting}
        onFocus={pause}
        onChange={(e) => {
          setName(e.target.value);
          setError(undefined);
          void pause();
        }}
        error={
          !valid
            ? invalid
            : rejected
              ? v.profileStatus === 'TAKEN'
                ? '名称已存在，请换一个别名。'
                : '工作站资料未通过校验，请修改别名后再提交。'
              : error
        }
        hint="同一矩阵内不能重名，最多 80 个字符。"
      />
      <dl className="station-enroll-id">
        <dt>机器名</dt>
        <dd>
          <bdi>{v.machineName ?? '未获取'}</bdi>
        </dd>
        <dt>所属矩阵</dt>
        <dd translate="no">{v.organizationId}</dd>
      </dl>
      {v.autoApplyAt ? (
        <AutoApply at={v.autoApplyAt} />
      ) : (
        <span className="station-name-note">已暂停自动申请，请确认别名后提交。</span>
      )}
      <Button
        type="submit"
        variant="primary"
        busy={submitting}
        disabled={busy || !valid || rejected}
      >
        提交申请
      </Button>
    </form>
  );
}

export function ProfileEditor({ snapshot: v, busy, profile }: Props) {
  const [draft, setDraft] = useState<{ name: string; revision: string }>();
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const editing = !!draft;
  const restore = useRef(false);
  useEffect(() => {
    if (editing) field.current?.select();
    else if (restore.current) {
      open.current?.focus();
      restore.current = false;
    }
  }, [editing]);
  function close() {
    restore.current = true;
    setDraft(undefined);
    setError(undefined);
  }
  const allowed = canRename(v);
  const reason =
    v.phase !== 'CONNECTED'
      ? '连接并核对资料后才能更改别名。'
      : v.profileStatus === 'UNSUPPORTED'
        ? '当前服务端不支持更改别名。'
        : v.profileStatus === 'LIMITED'
          ? '请求过于频繁，稍后将自动核对资料。'
          : '尚未取得工作站资料，请同步后再试。';
  if (!draft)
    return (
      <div className="station-rename">
        {allowed && v.profileRevision ? (
          <>
            <Button
              ref={open}
              density="compact"
              disabled={busy}
              onClick={() => {
                if (v.profileRevision)
                  setDraft({ name: stationLabel(v), revision: v.profileRevision });
                setSaved(undefined);
              }}
            >
              <Pencil aria-hidden size={14} />
              修改别名
            </Button>
            <span className="station-name-note" role="status">
              {saved === stationLabel(v)
                ? '工作站别名已保存。'
                : '改名不会影响登录、分配或采集记录。'}
            </span>
          </>
        ) : (
          <span className="station-name-note">{reason}</span>
        )}
      </div>
    );
  const stale = v.profileRevision !== draft.revision;
  const valid = stationName.safeParse(draft.name).success;
  const disabled = busy || !valid || !allowed || stale || draft.name.trim() === stationLabel(v);
  return (
    <form
      className="station-rename"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy && !e.nativeEvent.isComposing) close();
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (disabled) return;
        setSubmitting(true);
        const message = await profile({
          type: 'rename',
          displayName: draft.name.trim(),
          profileRevision: draft.revision,
        });
        setSubmitting(false);
        if (message) setError(message);
        else {
          setSaved(draft.name.trim());
          close();
        }
      }}
    >
      <div className="station-alias-field">
        <TextField
          ref={field}
          label="工作站别名"
          value={draft.name}
          readOnly={submitting}
          required
          hint="同一矩阵内不能重名，最多 80 个字符。"
          onChange={(e) => {
            setDraft({ ...draft, name: e.target.value });
            setError(undefined);
          }}
          error={
            !valid
              ? invalid
              : !allowed
                ? reason
                : stale
                  ? '别名已被修改，请核对上方的最新名称。'
                  : error
          }
        />
      </div>
      <div className="station-name-actions">
        {stale && allowed ? (
          <Button
            key="review"
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.preventDefault();
              if (v.profileRevision) setDraft({ ...draft, revision: v.profileRevision });
              setError(undefined);
              field.current?.focus();
            }}
          >
            已核对，保留输入
          </Button>
        ) : (
          <Button key="save" type="submit" variant="primary" disabled={disabled} busy={submitting}>
            保存别名
          </Button>
        )}
        <Button disabled={busy} onClick={close}>
          取消
        </Button>
      </div>
    </form>
  );
}

export function ProfileFacts({
  snapshot: v,
  time,
}: {
  snapshot: DeviceView;
  time: (s: string) => string;
}) {
  const dates = [
    ['首次加入', v.firstBoundAt],
    ['最近绑定', v.lastBoundAt],
    ['本次批准', v.approvedAt],
    ['本次绑定', v.boundAt],
  ];
  return (
    <>
      <div>
        <dt>机器名</dt>
        <dd>
          <bdi>{v.machineName ?? '未获取'}</bdi>
        </dd>
      </div>
      <div>
        <dt>别名来源</dt>
        <dd>{v.displayNameSource ? source[v.displayNameSource] : '暂无记录'}</dd>
      </div>
      {dates.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            {value ? (
              <time dateTime={value}>{time(value)}</time>
            ) : label === '首次加入' && v.firstBoundAtUnknown ? (
              '历史时间未知'
            ) : (
              '暂无记录'
            )}
          </dd>
        </div>
      ))}
    </>
  );
}
