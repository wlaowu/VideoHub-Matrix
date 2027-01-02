import { useMemo, useRef, useState } from 'react';
import { Button, TextField, Pagination, Segmented } from '../../components/ui';
import { readImport, partitionImport, type ImportBatch } from '../../api/discoveryImport';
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
  const [mode, setMode] = useState<'DISCOVER' | 'DIRECT'>('DISCOVER');
  const sequence = useRef(0);
  async function load(file?: File) {
    const ticket = ++sequence.current;
    setBatch(undefined);
    setError('');
    setPage(1);
    if (!file) return;
    try {
      const result = await readImport(file, true);
      if (sequence.current === ticket) setBatch(result);
    } catch {
      if (sequence.current === ticket)
        setError(
          '未能读取文件。请使用 UTF-8 TXT 或 Excel .xlsx，文件限 2 MiB、5000 行，确认时自动分片。',
        );
    }
  }
  const parts = useMemo(() => (batch ? partitionImport(batch, mode) : []), [batch, mode]);
  const [progress, mark] = useState('');
  const [sending, submitPending] = useState(false);
  const submitted = (() => {
    type ImportResult = {
      batchId?: string;
      rows?: {
        line: number;
        state?: string;
        selectedUid?: string | null;
        type?: string;
        candidates?: { creatorUid: string; displayName: string }[];
      }[];
    };
    const imports = (workspace.state?.local?.imports as ImportResult[] | undefined) ?? [];
    return new Map(imports.map((item) => [item.batchId, item]));
  })();
  const complete = parts.length > 0 && parts.every((part) => submitted.has(part.batchId));
  async function submit() {
    if (!batch || sending || workspace.locked) return;
    const ticket = sequence.current;
    submitPending(true);
    setError('');
    try {
      for (const [n, part] of parts.entries()) {
        if (ticket !== sequence.current) return;
        mark(`正在核对第 ${n + 1} / ${parts.length} 批`);
        const reply = await workspace.submit(part);
        if (!reply) {
          setError('核验中断。重新选择相同文件和用途即可继续，已确认记录不会重复添加。');
          return;
        }
      }
    } finally {
      submitPending(false);
      mark('');
    }
  }
  return (
    <div className="discovery-import">
      <TextField
        label="选择 Excel 或 TXT"
        type="file"
        accept=".xlsx,.txt"
        disabled={workspace.locked || sending}
        error={error}
        hint="首张表 A 列填文本，B 列可填 UID、抖音号、昵称、主页或视频。TXT 用制表符分隔。仅在本机预览，逐行核对后再添加。"
        onChange={(e) => void load(e.target.files?.[0])}
      />
      {batch && (
        <>
          <div className="discovery-toolbar">
            <Segmented
              label="导入用途"
              value={mode}
              options={[
                { value: 'DISCOVER', label: '发现候选' },
                { value: 'DIRECT', label: '指定领取' },
              ]}
              disabled={workspace.locked || sending}
              onChange={(value) => setMode(value as typeof mode)}
            />
            <Button
              density="compact"
              variant="primary"
              busy={sending}
              busyLabel="核验中…"
              disabled={workspace.locked || sending}
              onClick={submit}
            >
              提交批量核验
            </Button>
          </div>
          {progress && <p role="status">{progress}</p>}
          {complete && (
            <p role="status">
              批次已保存。
              {mode === 'DIRECT'
                ? '确认候选后尝试领取，已有归属的只补充线索。'
                : '只保存发现记录，不自动领取。'}
            </p>
          )}
          <p>
            导入批次 {batch.id.slice(0, 12)} · {batch.rows.length} 条原始输入
          </p>
          <ol>
            {batch.rows.slice((page - 1) * 6, page * 6).map((row) => {
              const part = parts.find((p) => p.rows.some((r) => r.line === row.line));
              const saved = part
                ? submitted.get(part.batchId)?.rows?.find((r) => r.line === row.line)
                : undefined;
              const existing = workspace.state?.creators.find((c) =>
                row.kind === 'UID'
                  ? c.uid === row.key
                  : row.kind === 'PROFILE' && c.catalog?.secUserId === row.key,
              );
              const state = row.duplicate
                ? `合并至第 ${row.duplicate} 行`
                : row.kind === 'BAD'
                  ? '解析失败，请改为文本'
                  : saved?.selectedUid
                    ? '已确认 · ' + saved.selectedUid
                    : saved?.state === 'BLOCKED'
                      ? '已受限'
                      : saved?.state === 'CONFLICT'
                        ? '需核对身份'
                        : saved?.state === 'INVALID'
                          ? '输入无效'
                          : saved?.state === 'UNRESOLVED'
                            ? '待解析'
                            : existing
                              ? '已存在'
                              : row.kind === 'UID'
                                ? '待确认 UID'
                                : '待核对';
              const candidates = saved?.candidates ?? [];
              return (
                <li key={row.line}>
                  <div className="discovery-import-row">
                    <span>第 {row.line} 行</span>
                    <bdi>{row.raw}</bdi>
                    <small>{state}</small>
                  </div>
                  <div className="discovery-import-actions">
                    {part &&
                      !row.duplicate &&
                      saved?.state === 'UNRESOLVED' &&
                      row.kind !== 'UID' &&
                      (row.kind === 'PROFILE' || workspace.state?.provider === 'mock') && (
                        <Button
                          density="compact"
                          disabled={workspace.locked || sending}
                          onClick={() =>
                            workspace.send({
                              action: 'resolveImport',
                              batchId: part.batchId,
                              line: row.line,
                            })
                          }
                        >
                          解析第 {row.line} 行
                        </Button>
                      )}
                    {!row.duplicate && !saved?.selectedUid && row.kind !== 'BAD' && (
                      <Button
                        density="compact"
                        disabled={workspace.locked || sending}
                        aria-label={'核对第 ' + row.line + ' 行'}
                        onClick={() => pick(row.raw, row.kind)}
                      >
                        核对
                      </Button>
                    )}
                    {part &&
                      !row.duplicate &&
                      !saved?.selectedUid &&
                      candidates.map((candidate) => (
                        <Button
                          key={candidate.creatorUid}
                          disabled={workspace.locked || sending}
                          density="compact"
                          onClick={() =>
                            workspace.send({
                              action: 'confirmImport',
                              batchId: part.batchId,
                              line: row.line,
                              creatorUid: candidate.creatorUid,
                            })
                          }
                        >
                          选择 {candidate.displayName}{' '}
                          {candidates.length > 1 ? `· ${candidate.creatorUid}` : ''}
                        </Button>
                      ))}
                  </div>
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
