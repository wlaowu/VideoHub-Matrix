import { useState } from 'react';
import { ArrowUp, Check, Copy } from 'lucide-react';
import type { Task } from '../../../../../contracts/workstation';
import { Button, IconButton, TaskStatus } from '../../components/ui';

type Props = {
  task: Task;
  number: string;
  ahead: number;
  stale: boolean;
  back: () => void;
};

function statusText({ task, ahead }: Props) {
  if (task.status === 'completed') return '全部分集已处理完毕';
  if (task.status === 'paused') return '已暂停，继续后按队列顺序处理';
  if (ahead) return `前方有 ${ahead} 个任务，轮到后自动开始`;
  return `正在模拟第 ${task.completed + 1} 集`;
}

export function TaskDetails(props: Props) {
  const { task, number, stale, back } = props;
  const { id, completed, total } = task;
  const [copy, setCopy] = useState<'idle' | 'success' | 'failed'>('idle');
  async function copyId() {
    try {
      await navigator.clipboard.writeText(id);
      setCopy('success');
    } catch {
      setCopy('failed');
    }
  }

  return (
    <>
      <header>
        <h2>任务 {number} 详情</h2>
        <Button density="compact" className="job-back" variant="ghost" onClick={back}>
          <ArrowUp size={14} aria-hidden="true" />
          返回列表
        </Button>
      </header>
      <div className="job-summary" data-state={stale ? 'stale' : task.status}>
        <div className="job-metric">
          <div>
            <span>{stale ? '上次完成进度' : '完成进度'}</span>
            <strong>{Math.floor((100 * completed) / total)}%</strong>
          </div>
          <div>
            <span>
              {completed} / {total} 集
            </span>
            <span>剩余 {total - completed} 集</span>
          </div>
        </div>
        <div className="job-caption">
          {stale ? <span>上次记录，等待重连</span> : <TaskStatus state={task.status} />}
          <span>每格 1 集</span>
        </div>
        <div className="job-episodes" aria-hidden="true" data-dense={total > 200}>
          {Array.from({ length: total }, (_, i) => (
            <span key={i} data-done={i < completed} />
          ))}
        </div>
        {!stale && <p>{statusText(props)}</p>}
      </div>
      <div className="job-identity">
        <div>
          <span>任务编号</span>
          <span role="status">
            {copy === 'failed' ? '请选中编号手动复制' : copy === 'success' ? '已复制' : ''}
          </span>
          <IconButton variant="ghost" label="复制任务编号" onClick={copyId}>
            {copy === 'success' ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
          </IconButton>
        </div>
        <span translate="no">{id}</span>
      </div>
    </>
  );
}
