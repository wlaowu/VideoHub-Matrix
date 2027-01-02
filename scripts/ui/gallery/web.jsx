import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../server/apps/frontend/src/app/global.scss';
import '../../../server/apps/frontend/src/fonts/matrix/typography.css';
import '../../../server/apps/frontend/src/components/matrix/workspace.css';
import i18n from '../../../server/libraries/react-shared-libraries/src/translation/i18next';
import {
  Button,
  Checkbox,
  Slider,
  Textarea,
  MultiSelect,
  ConfirmationDialog,
  MatrixLoadingState,
  ReadFailure,
  AccessDeniedState,
  Input,
  Select,
  Pagination,
  Table,
  TaskStatus,
  StatusBadge,
} from '../../../server/apps/frontend/src/components/matrix/ui';
import { Gallery } from './Shared';

function Pager({ compact, cursor, empty, label, ...props }) {
  return (
    <Pagination
      {...props}
      totalPages={cursor ? undefined : empty ? 0 : 12}
      variant={compact ? 'compact' : 'standard'}
      hasNextPage={cursor ? props.page < 3 : undefined}
      labels={{
        pagination: label + '分页',
        previous: '上一页',
        next: '下一页',
        page: '页码',
        of: ' /',
      }}
    />
  );
}
function Reset({ onReset }) {
  return (
    <Button data-reset="" onClick={onReset}>
      重置示例
    </Button>
  );
}
const tasks = [
  ['海岛来信', 'running', '分集转码', '18 / 24 集'],
  ['山野小店', 'queued', '封面检查', '0 / 3 张'],
  ['夜班列车', 'paused', '素材上传', '2 / 4 项'],
  ['花期将至', 'completed', '字幕校对', '16 / 16 集'],
];

function Operations() {
  const [stale, setStale] = useState(false);
  return (
    <>
      <div className="gallery-row status-heading">
        <h2>
          运营任务 <code>Table · TaskStatus</code>
        </h2>
        <Button secondary onClick={() => setStale(!stale)}>
          {stale ? '恢复连接' : '模拟断连'}
        </Button>
      </div>
      {stale && (
        <p className="spec-advice" role="status">
          以下为上次连接的记录。
        </p>
      )}
      <div data-example="status">
        <Table label="运营任务" minWidth={560}>
          <thead>
            <tr>
              <th scope="col">剧目</th>
              <th scope="col">任务状态</th>
              <th scope="col">当前阶段</th>
              <th scope="col">已确认进度</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map(([title, state, stage, progress]) => (
              <tr key={title}>
                <th scope="row">{title}</th>
                <td>
                  <TaskStatus state={state} stale={stale} />
                </td>
                <td>{stage}</td>
                <td translate="no">{progress}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <h2>
        回执状态 <code>StatusBadge</code>
      </h2>
      <div className="spec spec-receipts" data-example="receipts">
        <StatusBadge state="CONFIRMED">已确认</StatusBadge>
        <StatusBadge state="PENDING">处理中</StatusBadge>
        <StatusBadge state="REVIEW">待核实</StatusBadge>
        <StatusBadge state="FAILED">失败</StatusBadge>
      </div>
    </>
  );
}

function ReviewExample() {
  const [note, setNote] = useState('');
  const [review, setReview] = useState(true);
  const [notify, setNotify] = useState('off');
  const [scope, setScope] = useState([1]);
  const [state, setState] = useState('ready');
  const error = note.length > 60 ? '备注最多 60 个字符。' : undefined;
  return (
    <>
      <h2>
        复核设置 <code>Textarea · Checkbox · Slider · MultiSelect</code>
      </h2>
      <div data-example="review" className="spec">
        <Input
          name="previewPassword"
          label="密码显隐示例（仅限示例文本）"
          type="password"
          autoComplete="off"
          revealLabel="显示示例密码"
          disableForm
        />
        <div className="spec-review">
          <div>
            <Textarea
              label="复核备注"
              name="reviewNote"
              disableForm
              placeholder="例如，确认字幕与片尾一致…"
              value={note}
              aria-describedby="review-count"
              error={error}
              onChange={(event) => setNote(event.target.value)}
            />
            <p id="review-count">{note.length} / 60　仅用于本页预览</p>
          </div>
          <MultiSelect
            name="reviewScope"
            label="复核内容"
            options={[
              { label: '字幕', value: 1 },
              { label: '封面', value: 2 },
              { label: '片尾', value: 3 },
            ]}
            value={scope}
            onChange={setScope}
            hideErrors
          />
          <div className="spec-review-options">
            <Checkbox
              disableForm
              label="仅显示待复核项"
              checked={review}
              onChange={(event) => setReview(event.target.checked)}
            />
            <div className="gallery-row">
              <span>复核提醒</span>
              <Slider label="复核提醒" fill value={notify} onChange={setNotify} />
            </div>
            <Checkbox disableForm label="只读示例" checked disabled />
          </div>
        </div>
        <Select name="reviewOwner" label="长列表预览" disableForm hideErrors defaultValue="all">
          <option value="all">全部工作站</option>
          {Array.from({ length: 40 }, (_, i) => (
            <option key={i} value={String(i)} disabled={i === 38}>
              {i === 39
                ? '剪辑工作站 · Studio A · ' + '0123456789'.repeat(8)
                : `Studio ${String(i + 1).padStart(2, '0')}`}
            </option>
          ))}
        </Select>
        <div className="spec-review-actions">
          <Button secondary onClick={() => setState('confirm')} disabled={!note}>
            清空备注
          </Button>
          <Button
            secondary={state !== 'loading'}
            aria-pressed={state === 'loading'}
            onClick={() => setState(state === 'loading' ? 'ready' : 'loading')}
          >
            预览加载
          </Button>
          <Button
            secondary={state !== 'denied'}
            aria-pressed={state === 'denied'}
            onClick={() => setState(state === 'denied' ? 'ready' : 'denied')}
          >
            预览权限提示
          </Button>
          <Button
            secondary={state !== 'unavailable'}
            aria-pressed={state === 'unavailable'}
            onClick={() => setState(state === 'unavailable' ? 'ready' : 'unavailable')}
          >
            预览读取失败
          </Button>
        </div>
        {state === 'unavailable' && (
          <ReadFailure
            description="无法读取复核记录。"
            busy={false}
            onRetry={() => setState('ready')}
          />
        )}
        {state === 'loading' && <MatrixLoadingState label="正在读取复核记录…" />}
        {state === 'denied' && (
          <AccessDeniedState destination="#examples" destinationLabel="返回组件示例" />
        )}
      </div>
      {state === 'confirm' && (
        <ConfirmationDialog
          title="清空复核备注？"
          destructive
          description="只会清空本页示例中的备注，复核选项将保留。"
          confirmLabel="清空"
          onCancel={() => setState('ready')}
          onConfirm={() => {
            setNote('');
            setState('ready');
          }}
        />
      )}
    </>
  );
}

// The local preview uses the same Chinese wording regardless of the host browser.
i18n.changeLanguage('zh').then(() => {
  createRoot(document.getElementById('gallery')).render(
    <Gallery target="web" Pager={Pager} Reset={Reset} fields={{ Input, Select, Button }}>
      <Operations />
      <ReviewExample />
    </Gallery>,
  );
});
