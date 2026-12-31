import { useRef, useState } from 'react';
import { Button, TextField, Pagination } from '../../components/ui';
import { readImport, type ImportBatch } from '../../api/discoveryImport';
import type { Kind } from '../../domain/discovery';
import type { Workspace } from './useStation';

export function BatchImport({
  workspace,
  pick,
}: {
  workspace: Workspace;
  pick: (value: string, kind: Kind) => void;
}) {
  const [batch, setBatch] = useState<ImportBatch>();
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const sequence = useRef(0);
  async function load(file?: File) {
    const ticket = ++sequence.current;
    setBatch(undefined);
    setError('');
    setPage(1);
    if (!file) return;
    try {
      const result = await readImport(file);
      if (sequence.current === ticket) setBatch(result);
    } catch {
      if (sequence.current === ticket)
        setError('未能读取文件。请使用 UTF-8 TXT 或 Excel .xlsx，限 2 MB、1000 行。');
    }
  }
  return (
    <div className="discovery-import">
      <TextField
        label="选择 Excel 或 TXT"
        type="file"
        accept=".xlsx,.txt"
        disabled={workspace.locked}
        error={error}
        hint="首张表 A 列填文本，B 列可填 UID、抖音号、昵称、主页或视频。TXT 用制表符分隔。仅在本机预览，逐行核对后再添加。"
        onChange={(e) => void load(e.target.files?.[0])}
      />
      {batch && (
        <>
          <p>
            导入批次 {batch.id.slice(0, 12)} · {batch.rows.length} 条原始输入
          </p>
          <ol>
            {batch.rows.slice((page - 1) * 6, page * 6).map((row) => {
              const existing = workspace.state?.creators.find((c) =>
                row.kind === 'UID'
                  ? c.uid === row.key
                  : row.kind === 'PROFILE' && c.catalog?.secUserId === row.key,
              );
              const state = row.duplicate
                ? `合并至第 ${row.duplicate} 行`
                : row.kind === 'BAD'
                  ? '解析失败，请改为文本'
                  : existing
                    ? '已存在'
                    : row.kind === 'UID'
                      ? '待确认 UID'
                      : '待核对';
              return (
                <li key={row.line}>
                  <span>第 {row.line} 行</span>
                  <bdi>{row.raw}</bdi>
                  <small>{state}</small>
                  {!row.duplicate && row.kind !== 'BAD' && (
                    <Button
                      density="compact"
                      disabled={workspace.locked}
                      aria-label={'核对第 ' + row.line + ' 行'}
                      onClick={() => pick(row.raw, row.kind)}
                    >
                      核对
                    </Button>
                  )}
                </li>
              );
            })}
          </ol>
          {batch.rows.length > 6 && (
            <Pagination
              label="导入记录"
              pageSize={6}
              total={batch.rows.length}
              page={page}
              onChange={setPage}
            />
          )}
        </>
      )}
    </div>
  );
}
