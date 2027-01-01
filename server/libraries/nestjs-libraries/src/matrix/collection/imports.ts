import { noteWork } from './leads';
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
// Only a canonical file digest and matching mode may span multiple parts.
// A caller-supplied file name or the same digest on another station is unrelated.
function filePart(id: string, mode: string) {
  const found = /^(file-[a-f0-9]{64}-(DIRECT|DISCOVER)-)([1-9][0-9]{0,3})$/.exec(id);
  return found && found[2] === mode ? { prefix: found[1], part: Number(found[3]) } : null;
}
async function reconcileParts(
  tx: Tx,
  key: ReturnType<typeof batchKey>,
  mode: string,
  provider: Provider,
  rows: ImportRow[],
) {
  const file = filePart(key.batchId, mode);
  if (!file || file.part === 1) return rows;
  const { organizationId, workstationId } = key;
  const prior = await tx.matrixImportLine.findMany({
    where: {
      organizationId,
      workstationId,
      batchId: { startsWith: file.prefix },
      batch: { mode, provider },
      line: { lt: Math.min(...rows.map((r) => r.line)) },
    },
    orderBy: { line: 'asc' },
    select: {
      batchId: true,
      line: true,
      type: true,
      value: true,
      duplicateOf: true,
      selectedUid: true,
      decision: true,
      confirmedAt: true,
    },
  });
  const priorBatches = new Set(prior.map((r) => r.batchId));
  if (!priorBatches.has(file.prefix + (file.part - 1))) fail(409, 'BATCH_CONFLICT');
  const first = new Map<string, (typeof prior)[number]>();
  for (const r of prior) {
    if (
      r.duplicateOf === null &&
      filePart(r.batchId, mode) &&
      r.type !== 'INVALID' &&
      !first.has(r.type + ':' + r.value)
    )
      first.set(r.type + ':' + r.value, r);
  }
  return rows.map((row) => {
    const seen = first.get(row.type + ':' + row.value);
    return seen
      ? {
          ...row,
          duplicateOf: seen.line,
          selectedUid: seen.selectedUid,
          decision: seen.decision,
          confirmedAt: seen.confirmedAt,
        }
      : row;
  });
}
export async function batch(
  tx: Tx,
  actor: Station,
  mode: Provider,
  body: Body,
  rows: ImportRow[],
  displayNameSnapshot: string | null,
) {
  const key = batchKey(actor, body.batchId),
    inputHash = digest(body);
  const format = String(body.format);
  const purpose = body.mode === 'DIRECT' ? 'DIRECT' : 'DISCOVER';
  const prepared = format === 'ROWS' ? await reconcileParts(tx, key, purpose, mode, rows) : rows;
  const batch = await tx.matrixImportBatch.upsert({
    where: { organizationId_workstationId_batchId: key },
    create: {
      ...key,
      provider: mode,
      displayNameSnapshot,
      mode: purpose,
      format,
      inputHash,
      rows: { createMany: { data: prepared } },
    },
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
      include: { batch: { select: { provider: true, mode: true } } },
    });
  let row = await find(line);
  if (!row || row.batch.provider !== mode) fail(404, 'NOT_FOUND');
  const file = filePart(key.batchId, row.batch.mode);
  const range = {
    ...key,
    ...(file
      ? { batchId: { startsWith: file.prefix }, batch: { mode: row.batch.mode, provider: mode } }
      : {}),
  };
  if (row.duplicateOf !== null) {
    const original = await tx.matrixImportLine.findFirst({
      where: {
        ...range,
        line: row.duplicateOf,
        type: row.type,
        value: row.value,
        duplicateOf: null,
      },
      include: { batch: { select: { provider: true, mode: true } } },
    });
    if (!original) fail(409, 'ROW_CONFLICT');
    row = original;
  }
  const sourceKey = { ...key, batchId: row.batchId };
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
      'v7:' + mode + ':import:' + digest([sourceKey, row.line]),
      {
        kind: row.type,
        mode: row.batch.mode,
        batchId: sourceKey.batchId,
        line: row.line,
        value: row.value,
        ...(candidate.orderId ? { orderId: candidate.orderId } : {}),
        ...(row.type === 'VIDEO'
          ? { workId: row.value }
          : candidate.workId
          ? { workId: candidate.workId }
          : {}),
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
    if (row.type === 'VIDEO' || row.type === 'SHORT_LINK') {
      const workId = row.type === 'VIDEO' ? row.value : candidate.workId;
      if (workId) await noteWork(tx, actor, uid.creatorUid, workId, 'IMPORT', true);
    }
    const data = {
      decision: added ? 'NEW' : 'EXISTS',
      confirmedAt: new Date(),
      selectedUid: uid.creatorUid,
    };
    await tx.matrixImportLine.updateMany({
      where: {
        ...range,
        type: row.type,
        value: row.value,
        OR: [{ line: row.line }, { duplicateOf: row.line }],
      },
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
