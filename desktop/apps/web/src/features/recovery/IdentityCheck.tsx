import { useState } from 'react';
import { z } from 'zod';
import { Button } from '../../components/ui';
import type { Kind } from '../../domain/discovery';
import type { Workspace } from './useStation';
const result = z.object({
  batchId: z.string(),
  rows: z.array(
    z.object({
      line: z.number(),
      raw: z.string(),
      state: z.string(),
      selectedUid: z.string().nullable(),
      candidates: z.array(
        z.object({
          creatorUid: z.string().regex(/^\d+$/),
          displayName: z.string(),
          handle: z.string().nullish(),
          workId: z.string().nullish(),
        }),
      ),
    }),
  ),
});
export function IdentityCheck({
  workspace,
  raw,
  kind,
}: {
  workspace: Workspace;
  raw: string;
  kind: Kind;
}) {
  const [batchId, setId] = useState('');
  const type =
    kind === 'ACCOUNT'
      ? 'HANDLE'
      : kind === 'NAME'
        ? 'NICKNAME'
        : kind === 'VIDEO'
          ? 'VIDEO'
          : 'AUTO';
  const busy = workspace.locked;
  const saved = workspace.state?.local?.imports
    .map((v) => result.safeParse(v))
    .find((v) => v.success && v.data.batchId === batchId);
  const row = saved?.success ? saved.data.rows.find((r) => r.line === 1 && r.raw === raw) : null;
  async function preview() {
    const bytes = new TextEncoder().encode(type + '\n' + raw);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const id =
      'manual-' +
      Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    setId(id);
    workspace.send({
      action: 'importBatch',
      format: 'ROWS',
      mode: 'DIRECT',
      batchId: id,
      rows: [{ line: 1, type, raw }],
    });
  }
  return (
    <div className="lookup-choice">
      <Button
        density="compact"
        disabled={busy || !raw || new TextEncoder().encode(raw).length > 4096}
        onClick={() => void preview()}
      >
        核对矩阵记录
      </Button>
      {row?.selectedUid ? (
        <p>来源已保存 · UID {row.selectedUid}</p>
      ) : row?.state === 'UNRESOLVED' ? (
        workspace.state?.provider === 'mock' ? (
          <Button
            density="compact"
            disabled={busy}
            onClick={() => workspace.send({ action: 'resolveImport', batchId, line: 1 })}
          >
            解析候选 · 模拟源
          </Button>
        ) : (
          <span>当前来源不支持在线解析，请用完整主页链接。</span>
        )
      ) : row?.state === 'BLOCKED' ? (
        <span>当前博主受限。</span>
      ) : row?.state === 'CONFLICT' ? (
        <span>账号与主页不一致，暂不领取。</span>
      ) : (
        row?.candidates.map((c) => (
          <Button
            key={c.creatorUid}
            density="compact"
            disabled={busy}
            onClick={() =>
              workspace.send({
                action: 'confirmImport',
                batchId,
                line: 1,
                creatorUid: c.creatorUid,
              })
            }
          >
            确认添加 {c.displayName} · UID {c.creatorUid}
          </Button>
        ))
      )}
    </div>
  );
}
