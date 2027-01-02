import { validStationName } from '@gitroom/helpers/matrix/station-name';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { InsightHeader, StationProgress, useInsights } from './collection-insights';
import type { StationStats } from './collection-data';
import { useSearchParams } from 'next/navigation';
import { Monitor, Search, ChevronDown, ArrowRightLeft, UsersRound } from 'lucide-react';
import { Button, Input, Select } from '@gitroom/frontend/components/matrix/ui';
import {
  diagnostics,
  type Station,
  type Job,
  type Snapshot,
  type Actions,
  Status,
  Paged,
  active,
  statusKey,
  time,
  labels,
  elapsed,
  shortId,
} from './station-data';

const options = {
  online: '在线',
  offline: '离线',
  APPROVED: '待原机登记',
  DISABLED: '已禁用',
  UNBOUND: '已解绑',
  EXPIRED: '批准已过期',
  LEGACY: '历史设备',
};
const match = (text: string, query: string) =>
  text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

function SearchField({
  inputRef,
  value,
  set,
  placeholder,
}: {
  inputRef: React.Ref<HTMLInputElement>;
  value: string;
  set: (v: string) => void;
  placeholder: string;
}) {
  return (
    <Input
      label=""
      type="search"
      ref={inputRef}
      name="query"
      aria-label={placeholder}
      value={value}
      onChange={(e) => set(e.target.value)}
      icon={<Search size={16} />}
      placeholder={placeholder}
      disableForm
      removeError
    />
  );
}

function Transfer({
  station,
  job,
  data,
  disabled,
  confirm,
}: Actions & { station: Station; job: Job; data: Snapshot }) {
  const targets = data.stations.filter(
    (t) => t.workstationId !== station.workstationId && t.state === 'BOUND',
  );
  return (
    <form
      className="vh-transfer"
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        const id = new FormData(event.currentTarget).get('target');
        const target = targets.find((t) => t.workstationId === id);
        if (!target) return;
        confirm({
          action: 'transfer',
          data: {
            workstationId: station.workstationId,
            assignmentId: job.assignmentId,
            targetWorkstationId: target.workstationId,
          },
          summary:
            job.platform +
            ' · ' +
            job.creatorUid +
            '，原任务 ' +
            job.assignmentId +
            '，从 ' +
            (station.displayName ?? station.deviceName) +
            '（' +
            station.workstationId +
            '）转到 ' +
            (target.displayName ?? target.deviceName) +
            '（' +
            target.workstationId +
            '）。旧分配立即失效，素材不会自动转移。',
        });
      }}
    >
      <div className="vh-id">
        <p>
          {job.platform} · {job.releasedAt ? '已释放' : '有效分配'}
        </p>
        <b>{job.creatorUid}</b>
        <p>分配号 {job.assignmentId}</p>
        <Link href={'/collection?query=' + encodeURIComponent(job.creatorUid)} className="vh-more">
          查看采集原单
        </Link>
      </div>
      <div className="vh-row">
        <div>
          <Select
            label=""
            aria-label="接收工作站"
            name="target"
            required
            disableForm
            hideErrors
            disabled={disabled || !targets.length}
            defaultValue=""
          >
            <option value="">{targets.length ? '选择接收工作站' : '暂无其他已绑定工作站'}</option>
            {targets.map((t) => (
              <option key={t.workstationId} value={t.workstationId}>
                {t.displayName ?? t.deviceName} · {t.machineName ?? '机器名未知'} ·{' '}
                {shortId(t.workstationId)}
              </option>
            ))}
          </Select>
        </div>
        <Button disabled={disabled || !targets.length} type="submit" secondary>
          <ArrowRightLeft size={15} aria-hidden />
          转派
        </Button>
      </div>
    </form>
  );
}

export function StationList({ data, ...actions }: Actions & { data: Snapshot }) {
  const info = useInsights();
  const params = useSearchParams();
  const [filter, setFilter] = useState(params.get('status') === 'offline' ? 'offline' : '');
  const [query, setQuery] = useState('');
  const searchBox = useRef<HTMLInputElement>(null);
  const rows = data.stations.filter(
    (s) =>
      (!filter || statusKey(s) === filter) &&
      match([s.displayName ?? s.deviceName, s.machineName, s.workstationId].join(' '), query),
  );
  return (
    <>
      <InsightHeader info={info} />
      <section className="vh-box vh-list">
        <header className="vh-headrow">
          <h2>
            工作站列表<span className="vh-count">{rows.length}</span>
          </h2>
          <div className="vh-filters">
            <SearchField
              inputRef={searchBox}
              placeholder="搜索工作站名称或编号"
              value={query}
              set={setQuery}
            />
            <Select
              label=""
              aria-label="工作站状态"
              name="status"
              disableForm
              hideErrors
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">全部状态</option>
              {Object.entries(options).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          </div>
        </header>
        {rows.length > 0 ? (
          <>
            <div className="vh-grid vh-columns" aria-hidden>
              <span>工作站名称</span>
              <span>状态</span>
              <span>最近心跳</span>
              <span>已分配博主</span>
              <span>最近活动</span>
              <span>操作</span>
            </div>
            <Paged
              key={query + ':' + filter}
              items={rows}
              label="工作站分页"
              disabled={actions.disabled}
            >
              {(s) => (
                <StationLine
                  key={s.workstationId}
                  station={s}
                  data={data}
                  stats={info.stations.get(s.workstationId)}
                  {...actions}
                />
              )}
            </Paged>
          </>
        ) : (
          <div className="vh-empty">
            <span className="vh-empty-icon">
              <Monitor size={30} />
            </span>
            <h3>{data.stations.length ? '未找到匹配的工作站' : '暂无工作站'}</h3>
            {data.stations.length ? (
              <Button
                secondary
                onClick={() => {
                  setFilter('');
                  setQuery('');
                  searchBox.current?.focus();
                }}
              >
                清除筛选
              </Button>
            ) : (
              <p>
                {data.applications.length
                  ? '请先核对上方登记申请。'
                  : '在客户端发起登记申请，管理员核准后即可在这里查看工作站。'}
              </p>
            )}
          </div>
        )}
        <footer className="vh-foot">
          超过 {data.offlineAfterSeconds} 秒未联系显示离线，离线期间保留原任务。
        </footer>
      </section>
    </>
  );
}

function RenameStation({ station: s, disabled, confirm }: Actions & { station: Station }) {
  const [draft, setDraft] = useState<{ name: string; revision: string }>();
  const original = s.displayName ?? s.deviceName;
  const begin = () => setDraft({ name: original, revision: s.profileRevision });
  if (!draft || (draft.revision !== s.profileRevision && draft.name.trim() === original))
    return (
      <Button
        type="button"
        variant="quiet"
        disabled={disabled || !s.profileRevision}
        onClick={begin}
      >
        重命名
      </Button>
    );
  const stale = draft.revision !== s.profileRevision;
  const name = draft.name.trim();
  const valid = validStationName(draft.name);
  return (
    <form
      className="vh-profile-edit"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || disabled || stale || name === original) return;
        confirm({
          action: 'rename',
          data: {
            workstationId: s.workstationId,
            displayName: name,
            profileRevision: draft.revision,
          },
          summary: `将「${original}」（${s.workstationId}）改为「${name}」。不改变设备身份、当前会话和任务分配。`,
        });
      }}
    >
      <div>
        <Input
          label="工作站别名"
          name="displayName"
          type="text"
          disableForm
          required
          value={draft.name}
          disabled={disabled || stale}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          error={!valid ? '请输入 1–80 个字符，不可只含空白、控制字符或换行。' : undefined}
        />
      </div>
      {stale ? (
        <>
          <span role="status">别名已变更，请核对最新名称。</span>
          <Button type="button" variant="quiet" onClick={begin} disabled={disabled}>
            重新编辑
          </Button>
        </>
      ) : (
        <Button type="submit" disabled={disabled || !valid || name === original}>
          保存别名
        </Button>
      )}
      <Button type="button" variant="quiet" disabled={disabled} onClick={() => setDraft(undefined)}>
        取消
      </Button>
    </form>
  );
}

function StationLine({
  station: s,
  data,
  stats,
  ...actions
}: Actions & { station: Station; data: Snapshot; stats?: StationStats }) {
  const [open, setOpen] = useState(false);
  const { workstationId, revision, state } = s;
  const deviceName = s.displayName ?? s.deviceName;
  const latest = data.history.find(
    (item) =>
      item.workstationId === workstationId ||
      (item.action === 'transfer' && item.targetId === workstationId),
  );
  const ops: ('enable' | 'disable' | 'unbind')[] =
    state === 'DISABLED'
      ? ['enable']
      : state === 'UNBOUND' || state === 'LEGACY'
      ? ['disable']
      : ['disable', 'unbind'];
  return (
    <article className="vh-station" aria-label={'工作站 ' + deviceName} data-expanded={open}>
      <div className="vh-grid">
        <div className="vh-name">
          <span className="vh-symbol" data-tone={s.online ? 'green' : 'neutral'}>
            <Monitor size={18} />
          </span>
          <div>
            <h3>{deviceName}</h3>
            <small className="vh-muted">
              {s.machineName ?? '机器名未知'} · {shortId(workstationId)}
            </small>
          </div>
        </div>
        <div>
          <Status station={s} />
        </div>
        <time title={time(s.lastSeenAt)} data-label="最近心跳">
          {s.lastSeenAt ? elapsed(s.lastSeenAt, data.serverTime) : '尚未登记'}
        </time>
        <div data-label="已分配博主">{active(s)}</div>
        <div className="vh-last" data-label="最近活动">
          {latest ? (
            <>
              {labels[latest.action]}
              <small>{elapsed(latest.createdAt, data.serverTime)}</small>
            </>
          ) : (
            '暂无记录'
          )}
        </div>
        <div className="vh-actions">
          <Button
            variant="quiet"
            aria-expanded={open}
            disabled={actions.disabled}
            onClick={() => setOpen(!open)}
          >
            {open ? '收起' : '详情'}
            <ChevronDown aria-hidden size={13} />
          </Button>
          {ops.map((action) => (
            <Button
              key={action}
              variant={action === 'enable' ? 'quiet' : 'danger'}
              disabled={actions.disabled}
              onClick={() =>
                actions.confirm({
                  action,
                  data: { workstationId, revision },
                  summary:
                    deviceName +
                    '（' +
                    workstationId +
                    '）。' +
                    (action === 'enable'
                      ? '解禁不恢复旧会话或已释放任务。'
                      : labels[action] +
                        '将结束会话并释放当前任务。' +
                        (action === 'unbind' ? '再次使用需要重新审批。' : '')),
                })
              }
            >
              {labels[action]}
            </Button>
          ))}
        </div>
      </div>
      {stats && <StationProgress station={stats} />}
      {open && (
        <div className="vh-detail">
          <div className="vh-facts vh-profile-facts">
            <span>工作站编号 {workstationId}</span>
            <span>最后联系 {time(s.lastSeenAt)}</span>
            <span>分配版本 {revision}</span>
            <span>设备 {diagnostics(s)}</span>
            <span>申请时间 {s.appliedAt ? time(s.appliedAt) : '未知'}</span>
            <span>批准时间 {s.approvedAt ? time(s.approvedAt) : '未知'}</span>
            <span>
              本次绑定 {s.boundAt ? time(s.boundAt) : state === 'APPROVED' ? '待原机登记' : '未知'}
            </span>
            <span>
              首次加入{' '}
              {s.firstBoundAt
                ? time(s.firstBoundAt)
                : s.firstBoundAtUnknown
                ? '历史时间未知'
                : '尚未加入'}
            </span>
            <span>最近绑定 {s.lastBoundAt ? time(s.lastBoundAt) : '暂无记录'}</span>
            <span>
              别名来源 {{ USER: '工作站用户', ADMIN: '管理员', AUTO: '自动' }[s.displayNameSource]}{' '}
              · 资料版本 {s.profileRevision}
            </span>
          </div>
          <RenameStation station={s} {...actions} />
          {!s.assignments.length && <div className="vh-muted">暂无任务</div>}
          <Paged items={s.assignments} label={deviceName + ' 分配分页'} disabled={actions.disabled}>
            {(job) => (
              <Transfer key={job.assignmentId} job={job} station={s} data={data} {...actions} />
            )}
          </Paged>
        </div>
      )}
    </article>
  );
}

export function Ownership({ data, ...actions }: Actions & { data: Snapshot }) {
  const [query, setQuery] = useState('');
  const searchBox = useRef<HTMLInputElement>(null);
  const params = useSearchParams();
  const [filter, setFilter] = useState(params.get('status') === 'released' ? 'released' : '');
  const all = data.stations.flatMap((station) =>
    station.assignments.map((job) => ({ station, job })),
  );
  const rows = all.filter(
    ({ station, job }) =>
      match(
        [station.deviceName, job.platform, job.creatorUid, job.assignmentId].join(' '),
        query,
      ) &&
      (!filter || (filter === 'released') === !!job.releasedAt),
  );
  return (
    <section className="vh-box">
      <header className="vh-headrow">
        <h2>
          博主分配<span className="vh-count">{rows.length}</span>
        </h2>
        <div className="vh-filters">
          <SearchField
            inputRef={searchBox}
            value={query}
            set={setQuery}
            placeholder="搜索 UID、平台或工作站"
          />
          <Select
            label=""
            name="state"
            aria-label="归属状态"
            disableForm
            hideErrors
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">全部归属</option>
            <option value="active">有效分配</option>
            <option value="released">已释放</option>
          </Select>
        </div>
      </header>
      {!rows.length ? (
        <div className="vh-empty">
          <span className="vh-empty-icon">
            <UsersRound size={28} />
          </span>
          <h3>{all.length ? '没有匹配的博主' : '暂无博主分配记录'}</h3>
          <p>
            {all.length ? '请调整搜索条件。' : '工作站领取博主后，可在这里查看归属和转派任务。'}
          </p>
          {!!all.length && (
            <Button
              secondary
              onClick={() => {
                setQuery('');
                setFilter('');
                searchBox.current?.focus();
              }}
            >
              清除分配筛选
            </Button>
          )}
        </div>
      ) : (
        <Paged key={query + filter} items={rows} label="博主归属分页" disabled={actions.disabled}>
          {({ station, job }) => (
            <details className="vh-entry" key={job.assignmentId}>
              <summary>
                <span>
                  {job.platform === 'douyin' ? '抖音' : job.platform} ·{' '}
                  <bdi translate="no">{job.creatorUid}</bdi>
                </span>
                <span>
                  {job.releasedAt ? '原工作站' : '当前工作站'}　
                  {station.displayName ?? station.deviceName} · {shortId(station.workstationId)}
                </span>
                <span>{job.releasedAt ? '已释放' : '有效分配'}</span>
                <span className="vh-more">查看分配</span>
              </summary>
              <div className="vh-detail">
                <Transfer station={station} job={job} data={data} {...actions} />
              </div>
            </details>
          )}
        </Paged>
      )}
    </section>
  );
}
