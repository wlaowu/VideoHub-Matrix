import { useMemo, useReducer, useRef } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { Pause, Play, SearchX } from 'lucide-react';
import type { Task } from '../../../../../contracts/workstation';
import {
  Button,
  EmptyState,
  FilterButton,
  Pagination,
  SearchInput,
  Surface,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowButton,
  TaskProgress,
  TaskStatus,
  taskStateLabels,
  type TaskState,
} from '../../components/ui';
import { TaskDetails } from './TaskDetails';
import { taskQuery, updateTaskView } from './taskView';

type Props = {
  tasks: Task[];
  disabled: boolean;
  stale?: boolean;
  initialTaskId?: string;
  toggle: (task: Task) => void;
};

const pageSize = 10;
type Filter = 'all' | TaskState;
const filters: Filter[] = ['all', 'running', 'queued', 'paused', 'completed'];

function describeTasks(tasks: Task[]) {
  return tasks.map((task, index) => ({
    task,
    ahead: task.ahead ?? 0,
    state: task.status,
    number: String(index + 1).padStart(2, '0'),
  }));
}

type TaskRow = ReturnType<typeof describeTasks>[number] &
  Pick<Props, 'disabled' | 'toggle' | 'stale'> & {
    selected: boolean;
    select: (id: string) => void;
  };

const columns: ColumnDef<TaskRow>[] = [
  {
    id: 'task',
    header: '模拟任务',
    cell: ({ row }) => {
      const { task, number, selected, select } = row.original;
      return (
        <TableRowButton
          identifier={task.id}
          aria-label={`查看任务 ${number} 的详情，编号 ${task.id}`}
          aria-current={selected || undefined}
          onClick={() => select(task.id)}
        >
          任务 {number}
        </TableRowButton>
      );
    },
  },
  {
    id: 'state',
    header: '状态',
    cell: ({ row }) => <TaskStatus state={row.original.state} stale={row.original.stale} />,
  },
  {
    id: 'progress',
    header: '分集进度',
    cell: ({ row }) => {
      const { completed, total, id } = row.original.task;
      return (
        <TaskProgress
          state={row.original.state}
          stale={row.original.stale}
          label={`任务 ${id} 的分集进度`}
          completed={completed}
          total={total}
        />
      );
    },
  },
  {
    id: 'action',
    header: '操作',
    cell: ({ row }) => {
      const { task, disabled, toggle } = row.original;
      if (task.status === 'completed')
        return (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">无可用操作</span>
          </>
        );
      const pause = task.status !== 'paused';
      const Icon = pause ? Pause : Play;
      const label = pause ? '暂停' : '继续';
      return (
        <Button
          variant="row"
          disabled={disabled}
          aria-label={`${label}任务 ${task.id}`}
          onClick={() => toggle(task)}
        >
          <Icon size={13} aria-hidden="true" />
          {label}
        </Button>
      );
    },
  },
];

export function TaskTable({ tasks, disabled, stale = false, toggle, initialTaskId }: Props) {
  const [{ filter, search, selectedId }, updateView] = useReducer(updateTaskView, {
    search: '',
    filter: 'all',
    selectedId: initialTaskId ?? tasks.find((task) => task.status === 'running')?.id,
  });
  const details = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const query = taskQuery(search);
  const matching = useMemo(
    () => describeTasks(tasks).filter(({ task }) => task.id.toLowerCase().includes(query)),
    [tasks, query],
  );
  const visible = matching.filter((item) => filter === 'all' || item.state === filter);
  const index = Math.max(
    0,
    visible.findIndex((item) => item.task.id === selectedId),
  );
  const selected = visible[index];
  const pageIndex = Math.floor(index / pageSize);
  function select(id: string) {
    updateView({ selectedId: id });
    if (window.matchMedia('(max-width: 959px)').matches) {
      details.current?.focus();
      details.current?.scrollIntoView({ block: 'start' });
    }
  }
  const table = useReactTable({
    data: visible.map((item) => ({
      ...item,
      selected: item === selected,
      stale,
      disabled: disabled || stale,
      toggle,
      select,
    })),
    columns,
    getRowId: (item) => item.task.id,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    state: { pagination: { pageIndex, pageSize } },
    autoResetPageIndex: false,
  });

  return (
    <div className="job-workspace" data-stale={stale}>
      <Surface flush aria-label="模拟任务">
        <div className="job-tools">
          <div role="group" aria-label="筛选任务状态" className="job-filters">
            {filters.map((state) => (
              <FilterButton
                key={state}
                count={
                  state === 'all'
                    ? matching.length
                    : matching.filter((item) => item.state === state).length
                }
                aria-pressed={filter === state}
                onClick={() => updateView({ filter: state })}
              >
                {state === 'all' ? '全部' : taskStateLabels[state]}
              </FilterButton>
            ))}
          </div>
          <SearchInput
            className="job-search"
            ref={searchInput}
            name="task-search"
            aria-label="搜索任务编号"
            placeholder="搜索任务编号…"
            value={search}
            onChange={(event) => updateView({ search: event.target.value })}
          />
        </div>
        <span className="sr-only" role="status">
          {selected
            ? `共 ${visible.length} 个任务，第 ${pageIndex + 1} 页，任务 ${selected.number} ${stale ? '上次记录' : taskStateLabels[selected.state]}`
            : '当前筛选结果为 0 个任务'}
        </span>
        {!selected ? (
          <EmptyState
            icon={<SearchX aria-hidden="true" />}
            title="没有匹配的任务"
            description="试试其他任务编号或状态。"
            actions={
              <Button
                onClick={() => {
                  updateView({ search: '', filter: 'all' });
                  searchInput.current?.focus();
                }}
              >
                清除筛选
              </Button>
            }
          />
        ) : (
          <>
            <div className="job-list" ref={list}>
              <Table density="compact" className="job-table" aria-label="模拟任务列表">
                <TableHeader>
                  {table.getHeaderGroups().map((group) => (
                    <TableRow key={group.id}>
                      {group.headers.map((header) => (
                        <TableHead
                          key={header.id}
                          scope="col"
                          className={`job-column-${header.column.id}`}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </TableHead>
                      ))}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody>
                  {table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      data-selected={row.original.selected}
                      data-state={row.original.state}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {visible.length > pageSize && (
              <Pagination
                label="任务"
                page={pageIndex + 1}
                total={visible.length}
                pageSize={pageSize}
                onChange={(page) =>
                  updateView({ selectedId: visible[(page - 1) * pageSize].task.id })
                }
              />
            )}
          </>
        )}
      </Surface>
      {selected && (
        <Surface
          as="aside"
          className="job-details"
          ref={details}
          tabIndex={-1}
          aria-label="任务详情"
        >
          <TaskDetails
            key={selected.task.id}
            {...selected}
            stale={stale}
            back={() => list.current?.querySelector<HTMLButtonElement>('[aria-current]')?.focus()}
          />
        </Surface>
      )}
    </div>
  );
}
