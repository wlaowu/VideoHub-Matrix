import { useState } from 'react';
import { Monitor, Users } from 'lucide-react';
import { Input, Select, Button } from '@gitroom/frontend/components/matrix/ui';
import { Confirm } from './Confirm';
import { timestamp, type Catalog, type ViewProps } from './snapshot';
import styles from './recovery.module.css';

export function Stations({
  data,
  controls,
  manage,
  stale,
}: ViewProps & { manage: boolean; stale: boolean }) {
  const stations = data?.stations ?? [
    {
      name: data?.station ?? 'WS-01',
      disabled: false,
      beat: data?.beat ?? 0,
      offline: data?.offline,
      creators: null,
    },
  ];
  return (
    <div className={manage ? styles.stations : styles.stack}>
      {stations.map((s) => {
        const online = !s.offline && Date.now() - s.beat < 4500;
        const state = stale
          ? '状态未知'
          : !data
          ? '正在连接'
          : s.disabled
          ? '已禁用'
          : online
          ? '心跳正常'
          : '心跳中断';
        const action = s.disabled ? 'enable' : 'disable';
        return (
          <article
            aria-label={'工作站 ' + s.name}
            key={s.name}
            className={manage ? styles.station : undefined}
          >
            <h2>
              <Monitor size={18} />
              {s.name}
              <span
                role="status"
                className={styles.tag}
                data-state={state === '心跳正常' ? '已完成' : s.disabled ? '待核账' : undefined}
              >
                {s.name === 'WS-01' || s.disabled || stale ? state : online ? '在线' : '离线'}
              </span>
            </h2>
            <p>最近心跳　{timestamp(s.beat)}</p>
            {s.creators != null && (
              <p>
                归属博主 {s.creators} 位 · 任务{' '}
                {data?.jobs.filter((j) => j.station === s.name).length} 条
              </p>
            )}
            {manage && data?.stations && (
              <div className={styles.actions}>
                <Confirm
                  key={action + s.creators}
                  secondary={!s.disabled}
                  label={(s.disabled ? '启用 ' : '禁用 ') + s.name}
                  disabled={controls.disabled}
                  detail={
                    s.disabled
                      ? '允许工作站重新登记。原有归属不会自动恢复。'
                      : '将释放该工作站的 ' +
                        s.creators +
                        ' 位博主归属，工作站无法继续申请执行。已发生的费用和原单仍会保留。'
                  }
                  confirm={() => controls.write({ action, body: { station: s.name } })}
                />
              </div>
            )}
          </article>
        );
      })}
      {!stations.length && <p>尚无工作站登记。</p>}
    </div>
  );
}

const sourceNames: Record<string, string> = {
  HOT: '热门',
  SEARCH: '搜索',
  SIMILAR: '相似博主',
  IMPORT: '导入',
};
const progress = { UNREAD: '目录未读', INCOMPLETE: '目录未读完', COMPLETE: '目录已读完' };
function CatalogProgress({ catalog }: { catalog: Catalog }) {
  const complete = catalog.status === 'COMPLETE';
  return (
    <div className={styles.catalog}>
      <span className={styles.tag} data-state={complete ? '已完成' : undefined}>
        {progress[catalog.status] ?? '目录状态未知'}
      </span>
      <span>
        已读 {catalog.pages} 页 · 去重作品 {catalog.items.length} 部
      </span>
      <span>
        {catalog.screening === 'PASSED'
          ? '初筛已通过'
          : catalog.screening === 'PENDING'
          ? '等待初筛'
          : '初筛状态未知'}
      </span>
    </div>
  );
}
export function Creators({ data, controls }: ViewProps) {
  const [query, setQuery] = useState('');
  const [owner, setOwner] = useState('');
  const rows = data?.creators?.filter(
    (c) => c.uid.includes(query.trim()) && (!owner || (c.owner ?? 'none') === owner),
  );
  return (
    <section className={styles.panel}>
      <div className={styles.heading}>
        <h2>
          <Users size={18} />
          矩阵博主 <small>{rows?.length ?? '—'} 位</small>
        </h2>
        <div className={styles.filters}>
          <Input
            name="uid"
            disableForm
            removeError
            label="搜索 UID"
            placeholder="输入完整或部分 UID"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            name="owner"
            disableForm
            hideErrors
            label="归属工作站"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          >
            <option value="">全部归属</option>
            <option value="none">未分配</option>
            {data?.stations?.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </Select>
        </div>
      </div>
      {!rows?.length && (
        <div className={styles.empty}>
          <p>
            {!data
              ? '正在同步工作站…'
              : !rows
              ? '当前服务未提供博主数据。'
              : !data.creators?.length
              ? '尚未发现博主。'
              : '没有匹配的博主。'}
          </p>
          {(owner || query) && (
            <Button
              secondary
              onClick={() => {
                setOwner('');
                setQuery('');
              }}
            >
              清除筛选
            </Button>
          )}
        </div>
      )}
      {rows?.map((c) => {
        const target = data?.stations?.find((s) => s.name !== c.owner && !s.disabled);
        const assignmentId = c.assignmentId;
        return (
          <article className={styles.creator} key={c.uid} aria-label={'博主 ' + c.uid}>
            <div>
              {c.catalog && <h3>{c.catalog.displayName}</h3>}
              <strong>UID {c.uid}</strong>
              {c.catalog && <p>主页标识　{c.catalog.secUserId}</p>}
              <p>来源　{c.sources.map((v) => sourceNames[v] ?? v).join('、') || '未记录'}</p>
              <p>最近发现　{timestamp(c.lastSeen)}</p>
            </div>
            <div>
              <span className={styles.tag} data-state={c.owner ? '已完成' : undefined}>
                {c.owner ?? '未分配'}
              </span>
              <p>已完成 {c.completed} 条</p>
            </div>
            <div>
              {c.catalog?.blocked ? (
                <span className={styles.tag} data-state="待核账">
                  已限制采集
                </span>
              ) : c.owner && assignmentId && target ? (
                <Confirm
                  key={JSON.stringify([assignmentId, target.name])}
                  secondary
                  context={c.uid}
                  label={'转移至 ' + target.name}
                  detail={
                    '将博主 ' +
                    c.uid +
                    ' 从 ' +
                    c.owner +
                    ' 转移至 ' +
                    target.name +
                    '。原工作站的分配将失效。'
                  }
                  disabled={controls.disabled}
                  confirm={() =>
                    controls.write({
                      action: 'transfer',
                      body: { uid: c.uid, assignmentId, station: target.name },
                    })
                  }
                />
              ) : (
                <p>
                  {!c.owner ? '等待工作站添加' : !assignmentId ? '缺少分配编号' : '暂无可用目标站'}
                </p>
              )}
            </div>
            {c.catalog && <CatalogProgress catalog={c.catalog} />}
          </article>
        );
      })}
    </section>
  );
}
