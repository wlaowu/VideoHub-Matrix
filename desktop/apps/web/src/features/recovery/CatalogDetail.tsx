import { BookOpen, MoveHorizontal } from 'lucide-react';
import {
  Button,
  Segmented,
  Pagination,
  StatusLabel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui';
import { catalogAction } from './catalog';
import type { Catalog, Creator } from '../../api/collection';
import { creatorBlocked, owns, type Workspace } from './useStation';

const progress = { UNREAD: '未读', INCOMPLETE: '未读完', COMPLETE: '已读完' };
export function CatalogProgress({ catalog, gap = false }: { catalog: Catalog; gap?: boolean }) {
  return (
    <span className="collection-catalog-progress">
      <span>{gap ? '未读完' : progress[catalog.status]}</span>
      <span>已读 {catalog.pages} 页</span>
      <span>已展示 {catalog.items.length} 部作品</span>
    </span>
  );
}

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const clock = [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return clock + (ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '');
}

export function CatalogDetail({
  creator,
  workspace,
  mine,
}: {
  creator: Creator;
  workspace: Workspace;
  mine: boolean;
}) {
  const { catalog, uid, assignmentId } = creator;
  if (!catalog) return null;
  const local = mine && owns(workspace, creator);
  const track =
    local &&
    workspace.state?.local?.tracking.find((t) => t.uid === uid && t.assignmentId === assignmentId);
  const detail = workspace.state?.local?.history;
  const history =
    local && detail?.uid === uid && detail.assignmentId === assignmentId ? detail : undefined;
  const items = history?.items ?? catalog.items;
  const afterGap =
    !!track && track.gapCount > 0 && catalog.pages === 0 && creator.nextPosition?.cursor !== '0';
  const action =
    local &&
    assignmentId?.trim() &&
    creator.nextPosition &&
    (afterGap
      ? catalog.screening === 'PASSED' && !catalog.blocked
        ? '继续采集'
        : undefined
      : catalogAction(catalog));
  const label = creator.deferredRequestId ? '重新核验并采集' : action;
  const pending = catalog.screening === 'PENDING';
  const unresolved =
    local && workspace.state?.jobs.find((j) => j.uid === uid && j.state !== 'CONFIRMED' && j.fault);
  return (
    <section className="collection-catalog" aria-label={catalog.displayName + ' 的作品目录'}>
      <div className="catalog-head">
        <h3>
          <BookOpen size={16} /> {catalog.displayName} · 作品目录
        </h3>
        <CatalogProgress catalog={catalog} gap={!!track && track.gapCount > 0} />
        <StatusLabel tone={pending ? 'neutral' : 'success'}>
          初筛 · {pending ? '待评估' : '已通过'}
        </StatusLabel>
        {action && assignmentId && (
          <Button
            density="compact"
            variant="primary"
            aria-label={label + ' ' + uid}
            disabled={creatorBlocked(workspace, creator)}
            onClick={() => workspace.send({ action: 'collectCreator', uid, assignmentId })}
          >
            {label}
          </Button>
        )}
      </div>
      {track && assignmentId && (
        <div className="catalog-tracking">
          <Segmented
            label="本机跟踪方式"
            disabled={workspace.locked}
            value={track.mode}
            options={[
              { value: 'MANUAL', label: '手动采集' },
              {
                value: 'CATALOG',
                label: '仅更新目录',
                disabled: workspace.state?.provider !== 'mock',
              },
              { value: 'AUTO', label: '自动采集', disabled: workspace.state?.provider !== 'mock' },
              { value: 'PAUSED', label: '暂停跟踪' },
            ]}
            onChange={(mode) => workspace.send({ action: 'track', assignmentId, uid, mode })}
          />
          <p>
            {track.mode === 'PAUSED'
              ? '已暂停本机后续采集。'
              : track.mode === 'MANUAL'
                ? '按需核对，采集前仍须核权。'
                : '已保存跟踪偏好，后续增量仍需矩阵开放新批次。'}{' '}
            {track.last && track.next
              ? '上次完整核对 ' +
                new Date(track.last).toLocaleDateString('zh-CN') +
                ' · 计划检查 ' +
                new Date(track.next).toLocaleDateString('zh-CN')
              : '尚无本机完整核对时间。'}
          </p>
          {!!track.gapCount && (
            <p className="collection-warning">未读完 · {track.gapCount} 处空页缺口待核对。</p>
          )}
          <div className="discovery-toolbar">
            <Button
              density="compact"
              disabled={workspace.locked}
              onClick={() => workspace.send({ action: 'history', uid, assignmentId, offset: 0 })}
            >
              查看本机历史
            </Button>
            {history && (
              <p role="status">
                本机已确认 {history.total} 部 · 初筛样本 {history.sampleSize} 部 ·{' '}
                {history.assessment?.genre ?? '待评估'}
              </p>
            )}
          </div>
          {history && (
            <p>
              本页散发 {history.supplements.standalone} 部 · 普通合集{' '}
              {history.supplements.mixes.length} 个 {history.supplements.mixes.join('、')}
              。目录内已排除平台剧 {history.types.excluded} 部，类型冲突 {history.types.review}{' '}
              部，类型待核 {history.types.unknown} 部。
            </p>
          )}
          {history?.assessment && (
            <p>
              {history.assessment.rationale} · {history.assessment.uncertain.join('、')}
            </p>
          )}
          {history && history.total > 20 && (
            <Pagination
              label="本机作品"
              page={1 + history.offset / 20}
              total={history.total}
              pageSize={20}
              onChange={(page) =>
                workspace.send({ action: 'history', uid, assignmentId, offset: (page - 1) * 20 })
              }
            />
          )}
        </div>
      )}
      {local && creator.deferredRequestId && (
        <p className="collection-warning" role="status">
          上次请求未放行。请在限制解除后重新核验原任务。
        </p>
      )}
      {unresolved && (
        <p className="collection-warning" role="status">
          {unresolved.fault === 'CATALOG_NO_PROGRESS'
            ? '整页作品重复，已停止翻页。'
            : unresolved.fault === 'IDENTITY_CONFLICT'
              ? '博主身份冲突。'
              : '采集异常。'}
          请在异常任务中核对原单。
        </p>
      )}
      {catalog.blocked ? (
        <p className="collection-warning">命中矩阵限制，禁止采集。</p>
      ) : !local ? (
        <p>共享目录 · 仅供查看</p>
      ) : !assignmentId?.trim() ? (
        <p>待核验分配</p>
      ) : pending && catalog.pages > 0 && catalog.status !== 'COMPLETE' ? (
        <p>已保留首屏，等待初筛通过后读取历史页。</p>
      ) : null}
      {items.length ? (
        <>
          <p className="catalog-scroll-hint">
            <MoveHorizontal size={14} aria-hidden="true" />
            左右滚动查看全部列
          </p>
          <div className="collection-table" role="region" aria-label="作品列表" tabIndex={0}>
            <Table density="compact" aria-label="已确认的作品">
              <TableHeader>
                <TableRow>
                  {['作品标题 / ID', '集号', '发布时间（本地）', '时长', '合集 ID'].map((label) => (
                    <TableHead scope="col" key={label}>
                      {label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.workId}>
                    <TableCell>
                      <strong translate="no">{item.title}</strong>
                      <p translate="no">{item.workId}</p>
                    </TableCell>
                    <TableCell>{item.episode ?? '未知'}</TableCell>
                    <TableCell>
                      <time dateTime={item.publishedAt}>
                        {new Date(item.publishedAt).toLocaleString('zh-CN', { hour12: false })}
                      </time>
                    </TableCell>
                    <TableCell>{duration(item.durationMs)}</TableCell>
                    <TableCell translate="no">{item.mixId ?? '未知'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      ) : (
        <p>
          {!local
            ? '仅负责工作站可查看作品明细。'
            : history
              ? '本机尚无已确认的历史记录。'
              : catalog.status === 'COMPLETE'
                ? '暂无可见作品。'
                : '暂无已确认的作品。'}
        </p>
      )}
    </section>
  );
}
