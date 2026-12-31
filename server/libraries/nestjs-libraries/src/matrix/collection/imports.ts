import { confirmedPage } from './pagination';
import { restriction } from './creators';
import { resolveCreator } from './input';
import { type Body, type Tx, check, creator, identifier, message, digest, fail } from './input';
import { canClaim, remember } from './creators';
import type { Provider, Station } from './provider';
import type { ImportRow } from './import-rows';
export { parseImport } from './import-rows';

const platform = 'douyin';
async function candidates(tx: Tx, organizationId: string, { type, value }: ImportRow) {
  if (type === 'INVALID') return { items: [], blocked: false, conflict: false };
  const found = await tx.matrixCatalogProfile.findMany({
    where: {
      ...(type === 'SHORT_LINK' ? { creatorUid: { in: [] } } : {}),
      organizationId,
      platform,
      ...(type === 'PROFILE'
        ? { secUserId: value }
        : type === 'VIDEO'
        ? { works: { some: { workId: value } } }
        : type === 'UID'
        ? { creatorUid: value }
        : type === 'HANDLE'
        ? { handle: value }
        : type === 'NICKNAME'
        ? { displayName: value }
        : { OR: [{ handle: value }, { displayName: value }] }),
    },
    orderBy: { creatorUid: 'asc' },
    take: 51,
    select: {
      creatorUid: true,
      secUserId: true,
      displayName: true,
      handle: true,
      followers: true,
      avatar: true,
    },
  });
  const values = new Map<string, (typeof found)[number] & { orderId?: string; workId?: string }>();
  for (const item of found) values.set(item.creatorUid, item);
  const result = await tx.matrixSourceOrder.findFirst({
    where: {
      organizationId,
      endpoint: resolveCreator,
      params: { equals: { platform, type, value } },
      acceptedExecution: { not: null },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });
  let conflict = false,
    blocked = false;
  if (result && (await confirmedPage(tx, result))) {
    for (const item of (result.page as { items: ((typeof found)[number] & { workId?: string })[] })
      .items) {
      const existing = values.get(item.creatorUid);
      if (existing && existing.secUserId !== item.secUserId) {
        conflict = true;
        continue;
      }
      values.set(item.creatorUid, { ...item, orderId: result.id });
    }
  }
  if (type === 'UID' && !values.size)
    values.set(value, {
      creatorUid: value,
      secUserId: null,
      displayName: null,
      handle: null,
      followers: null,
      avatar: null,
    });
  if (values.size) {
    const excluded = await tx.matrixSourceCreator.findMany({
      where: { organizationId, platform, creatorUid: { in: [...values.keys()] } },
    });
    for (const row of excluded)
      if (restriction(row)) {
        blocked = true;
        values.delete(row.creatorUid);
      }
    const identities = await tx.matrixCatalogProfile.findMany({
      where: {
        organizationId,
        platform,
        OR: [
          { creatorUid: { in: [...values.keys()] } },
          { secUserId: { in: [...values.values()].map((c) => c.secUserId).filter(Boolean) } },
        ],
      },
    });
    for (const candidate of values.values())
      if (
        identities.some(
          (row) =>
            (row.creatorUid === candidate.creatorUid) !== (row.secUserId === candidate.secUserId),
        )
      ) {
        conflict = true;
        values.delete(candidate.creatorUid);
      }
  }
  return { items: [...values.values()], blocked, conflict };
}
function batchKey(actor: Station, id: unknown) {
  return {
    organizationId: actor.organizationId,
    workstationId: actor.workstationId,
    batchId: identifier(id),
  };
}
export async function batch(tx: Tx, actor: Station, mode: Provider, body: Body, rows: ImportRow[]) {
  const key = batchKey(actor, body.batchId),
    inputHash = digest(body);
  const format = String(body.format);
  const batch = await tx.matrixImportBatch.upsert({
    where: { organizationId_workstationId_batchId: key },
    create: { ...key, provider: mode, format, inputHash, rows: { createMany: { data: rows } } },
    update: {},
    include: { rows: { orderBy: { line: 'asc' } } },
  });
  if (batch.inputHash !== inputHash || batch.provider !== mode) fail(409, 'BATCH_CONFLICT');
  const matches = new Map<number, Awaited<ReturnType<typeof candidates>>>();
  for (const row of batch.rows)
    if (row.duplicateOf === null)
      matches.set(row.line, await candidates(tx, key.organizationId, row));
  const view = [];
  for (const row of batch.rows) {
    const { line, type, value, raw, duplicateOf, selectedUid, decision } = row;

    const found = matches.get(duplicateOf ?? line);
    const available = found?.items ?? [];
    const state =
      duplicateOf !== null
        ? 'DUPLICATE'
        : decision ??
          (type === 'INVALID'
            ? 'INVALID'
            : found?.conflict
            ? 'CONFLICT'
            : found?.blocked && !available.length
            ? 'BLOCKED'
            : available.length === 0
            ? 'UNRESOLVED'
            : available.length === 1 && !['AUTO', 'NICKNAME'].includes(type)
            ? 'READY'
            : 'CHOOSE');
    view.push({ line, type, value, raw, duplicateOf, selectedUid, state, candidates: available });
  }
  return { version: 1, batchId: key.batchId, rows: view };
}
export async function confirm(tx: Tx, actor: Station, mode: Provider, body: Body) {
  message(body, ['batchId', 'line', 'creatorUid']);
  const { line } = body;
  check(typeof line === 'number' && Number.isInteger(line) && line > 0 && line <= 1048576);
  const key = batchKey(actor, body.batchId);
  const { organizationId } = key;
  const uid = creator({ platform, creatorUid: body.creatorUid });
  const find = (line: number) =>
    tx.matrixImportLine.findUnique({
      where: { organizationId_workstationId_batchId_line: { ...key, line } },
      include: { batch: { select: { provider: true } } },
    });
  let row = await find(line);
  if (!row || row.batch.provider !== mode) fail(404, 'NOT_FOUND');
  if (row.duplicateOf !== null) row = await find(row.duplicateOf);
  await canClaim(tx, { organizationId, ...uid });
  if (row.selectedUid && row.selectedUid !== uid.creatorUid) fail(409, 'ROW_CONFLICT');
  if (!row.selectedUid) {
    const matches = await candidates(tx, organizationId, row);
    const candidate = matches.items.find((x) => x.creatorUid === uid.creatorUid);
    if (!candidate || matches.conflict) fail(409, 'CANDIDATE_REQUIRED');
    const added = await remember(
      tx,
      actor,
      uid,
      'IMPORT',
      'v7:' + mode + ':import:' + digest([key, row.line]),
      {
        kind: row.type,
        batchId: key.batchId,
        line: row.line,
        value: row.value,
        ...(candidate.orderId ? { orderId: candidate.orderId } : {}),
        ...(candidate.workId ? { workId: candidate.workId } : {}),
      },
    );
    if (candidate.secUserId) {
      const { secUserId, displayName, handle, avatar, followers } = candidate;
      await tx.matrixCatalogProfile.upsert({
        where: { organizationId_platform_creatorUid: { organizationId, ...uid } },
        create: { organizationId, ...uid, secUserId, displayName, handle, avatar, followers },
        update: {},
      });
    }
    const data = {
      decision: added ? 'NEW' : 'EXISTS',
      confirmedAt: new Date(),
      selectedUid: uid.creatorUid,
    };
    await tx.matrixImportLine.updateMany({
      where: { ...key, OR: [{ line: row.line }, { duplicateOf: row.line }] },
      data,
    });
    row.decision = data.decision;
  }
  return {
    version: 1,
    batchId: key.batchId,
    line,
    creatorUid: uid.creatorUid,
    state: row.decision,
  };
}
