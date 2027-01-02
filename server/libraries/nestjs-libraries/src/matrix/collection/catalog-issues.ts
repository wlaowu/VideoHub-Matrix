import type { MatrixSourceOrder } from '@prisma/client';
import {
  assignedCreator,
  check,
  classificationFields,
  digest,
  fail,
  fields,
  type Tx,
  type Body,
} from './input';

// A page may have zero usable works without having been an empty input page.
// Keep the original positions before deduplication and never guess a work ID.
export async function separate(
  tx: Tx,
  order: MatrixSourceOrder,
  items: unknown[],
  duplicates?: Map<number, string>,
) {
  if (items.length > 20) fail(413, 'PAGE_TOO_LARGE');
  const key = { organizationId: order.organizationId, ...assignedCreator(order.params) };
  const records: Body[] = [],
    indexes: number[] = [];
  const issues: { itemIndex: number; reason: string; itemHash: string; workId: string | null }[] =
    [];
  const ids = items
    .map((item) => (item as Body)?.workId)
    .filter((id): id is string => typeof id === 'string' && /^\d{1,256}$/.test(id));
  const differentAuthor = {
    where: {
      organizationId: key.organizationId,
      platform: key.platform,
      creatorUid: { not: key.creatorUid },
      workId: { in: ids },
    },
    select: { workId: true },
  };
  const other = await tx.matrixCatalogWork.findMany(differentAuthor);
  const leads = await tx.matrixDiscoveryWork.findMany(differentAuthor);
  const foreign = new Set([...other, ...leads].map((row) => row.workId));
  for (const [itemIndex, item] of items.entries()) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      fields(item, [
        'workId',
        'title',
        'episode',
        'durationMs',
        'mixId',
        'publishedAt',
        'mixName',
        'topics',
        'suggestWords',
        'workType',
        ...classificationFields,
        'classificationHistory',
        'pinned',
        'homePosition',
        'mixPosition',
        'creatorUid',
        'sourceDigest',
      ]);
    }
    const anchor = (item as Body)?.sourceDigest;
    if (anchor !== undefined)
      check(typeof anchor === 'string' && /^sha256:[0-9a-f]{64}$/.test(anchor));
    const id = (item as Body)?.workId;
    const workId = typeof id === 'string' && /^\d{1,256}$/.test(id) ? id : null;
    const mismatchedAuthor =
      item &&
      typeof item === 'object' &&
      'creatorUid' in item &&
      item.creatorUid !== key.creatorUid;
    const repeated = duplicates?.get(itemIndex);
    const reason = repeated
      ? 'DUPLICATE_ID'
      : !workId
      ? 'INVALID_ID'
      : mismatchedAuthor || foreign.has(workId)
      ? 'IDENTITY_CONFLICT'
      : null;
    if (reason) {
      issues.push({
        itemIndex,
        reason,
        itemHash: typeof anchor === 'string' ? anchor : repeated ?? digest(item),
        workId: repeated ? null : workId,
      });
      continue;
    }
    const { creatorUid, sourceDigest, ...valid } = item as Body;
    records.push(valid);
    indexes.push(itemIndex);
  }
  return {
    items: records,
    indexes,
    issues,
    // Only a later authorized observation of the same source digest and owner
    // can repair an earlier issue. Do not infer identity from a title/position.
    async repair(executionId: string) {
      const anchors = new Map<string, Set<string>>();
      for (const index of indexes) {
        const row = items[index] as Body;
        if (typeof row.sourceDigest !== 'string') continue;
        const ids = anchors.get(row.sourceDigest) ?? new Set<string>();
        ids.add(row.workId as string);
        anchors.set(row.sourceDigest, ids);
      }
      for (const [itemHash, ids] of anchors) {
        if (ids.size !== 1) continue;
        const [workId] = ids;
        await tx.matrixCatalogIssue.updateMany({
          where: {
            ...key,
            itemHash,
            repairedAt: null,
            executionId: { not: executionId },
            OR: [{ workId: null }, { workId }],
          },
          data: { workId, repairedAt: new Date() },
        });
      }
    },
    async persist(executionId: string) {
      if (issues.length)
        await tx.matrixCatalogIssue.createMany({
          data: issues.map((issue) => ({
            ...key,
            orderId: order.id,
            executionId,
            itemCount: items.length,
            ...issue,
          })),
        });
    },
  };
}
