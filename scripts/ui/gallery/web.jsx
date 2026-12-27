import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../server/apps/frontend/src/app/global.scss';
import '../../../server/apps/frontend/src/fonts/matrix/typography.css';
import i18n from '../../../server/libraries/react-shared-libraries/src/translation/i18next';
import {
  Button,
  Input,
  Select,
  Pagination,
  Table,
  TaskStatus,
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
    </>
  );
}

// The local preview uses the same Chinese wording regardless of the host browser.
i18n.changeLanguage('zh').then(() => {
  createRoot(document.getElementById('gallery')).render(
    <Gallery target="web" Pager={Pager} Reset={Reset} fields={{ Input, Select, Button }}>
      <Operations />
    </Gallery>,
  );
});
