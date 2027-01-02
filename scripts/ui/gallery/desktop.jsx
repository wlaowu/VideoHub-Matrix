import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../desktop/apps/web/src/styles.css';
import {
  Button,
  TextField,
  Select,
  Pagination,
  TaskProgress,
  TaskStatus,
  Tooltip,
  taskStateLabels,
} from '../../../desktop/apps/web/src/components/ui';
import { Gallery } from './Shared';

function Pager({ compact, cursor, empty, ...props }) {
  return (
    <Pagination
      {...props}
      pageSize={10}
      total={cursor ? undefined : empty ? 0 : 120}
      itemCount={cursor ? 10 : undefined}
      hasNextPage={props.page < 3}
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
function TaskExamples() {
  const [stale, setStale] = useState(false);
  return (
    <>
      <div className="gallery-row status-heading">
        <h2>
          任务状态 <code>TaskStatus · TaskProgress</code>
        </h2>
        <Tooltip content="切换本页的连接状态" side="right">
          <Button density="compact" onClick={() => setStale(!stale)}>
            {stale ? '恢复连接' : '模拟断连'}
          </Button>
        </Tooltip>
      </div>
      {stale && (
        <p className="spec-advice" role="status">
          以下为上次连接的记录。
        </p>
      )}
      <div data-example="status" className="spec status-grid">
        {Object.entries({ running: 76, queued: 0, paused: 43, completed: 120 }).map(
          ([state, completed]) => (
            <div key={state}>
              <TaskStatus state={state} stale={stale} />
              <TaskProgress
                state={state}
                stale={stale}
                label={taskStateLabels[state] + '任务进度'}
                total={120}
                completed={completed}
              />
            </div>
          ),
        )}
      </div>
      <div className="spec" data-example="file">
        <TextField
          type="file"
          label="本地文件预览"
          accept=".txt,.xlsx"
          hint="仅展示文件名，不上传文件。"
        />
      </div>
    </>
  );
}
createRoot(document.getElementById('gallery')).render(
  <Gallery
    target="desktop"
    Pager={Pager}
    Reset={Reset}
    fields={{ Input: TextField, Select, Button }}
  >
    <TaskExamples />
  </Gallery>,
);
