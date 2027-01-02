import { repeatedCatalogPage, validateNext } from './pagination';
import type { MatrixSourceOrder, Prisma } from '@prisma/client';
import type { DeviceContext } from '../devices';
import { remember, restriction, denyRestriction } from './creators';
import {
  assignedCreator,
  catalog,
  check,
  digest,
  discovery,
  fail,
  profile,
  secId,
  type Body,
  type Tx,
  type pageData,
  type query,
  type work,
} from './input';

type Request =
  | Pick<MatrixSourceOrder, 'endpoint' | 'batchId' | 'params' | 'position'>
  | ReturnType<typeof query>;
type Page = ReturnType<typeof pageData>;
function verified(tx: Tx, organizationId: string, params: unknown) {
  const secUserId = secId((params as Body).secUserId);
  return tx.matrixCatalogProfile.findUnique({
    where: { organizationId_platform_secUserId: { organizationId, platform: 'douyin', secUserId } },
    include: { creator: true },
  });
}

// A paid order is reusable only while its verified identity still matches.
export async function matchesProfile(tx: Tx, order: MatrixSourceOrder) {
  const mapped = await verified(tx, order.organizationId, order.params);
  if (!mapped) return false;
  const { platform, creatorUid, secUserId, displayName } = mapped;
  const item = (order.page as { items?: Body[] })?.items?.[0];
  const extras = Object.fromEntries(
    ['handle', 'followers', 'avatar'].filter((k) => item && k in item).map((k) => [k, item[k]]),
  );
  return (
    order.pageHash ===
    digest({
      items: [{ platform, creatorUid, secUserId, displayName, source: 'IMPORT', ...extras }],
      hasMore: false,
      nextPosition: null,
    })
  );
}

// Called under the same organization lock as claim, admission and receipt writes.
// Reading a cached page still needs the current assignment and screening decision.
export async function restrictionFor(
  tx: Tx,
  organizationId: string,
  request: Request,
  advancing = false,
) {
  const { endpoint, params, batchId } = request;
  if (endpoint === discovery || endpoint === 'mock.creator.resolve') return null;
  if (endpoint === profile) {
    const mapped = await verified(tx, organizationId, params);
    // Fail closed if there is a mapping but the corresponding paid page is unavailable.
    return restriction(mapped?.creator) ?? (advancing && mapped ? 'POLICY_CHANGED' : null);
  }
  const key = { organizationId, ...assignedCreator(params) };
  const row = await tx.matrixSourceCreator.findUnique({
    where: { organizationId_platform_creatorUid: key },
    include: { profile: true },
  });
  if (
    advancing &&
    row?.restrictedAt &&
    'createdAt' in request &&
    request.createdAt <= row.restrictedAt
  )
    return 'POLICY_CHANGED';
  const code = restriction(row);
  if (code) return code;
  if (endpoint !== catalog)
    return row?.profile && row.screening !== 'PASSED' ? 'SCREENING_REQUIRED' : null;
  if (!row?.profile || row.profile.secUserId !== (params as Body).secUserId)
    return 'IDENTITY_CONFLICT';
  const cursor = (request.position as Body).cursor;
  const newRound = row.profile.catalogBatchId && row.profile.catalogBatchId !== batchId;
  if (newRound && !(cursor === '0' && (row.profile.catalogCursor === null || row.profile.hasGap)))
    return 'POLICY_CHANGED';
  const manual =
    !!row.manualAssignment &&
    row.autoFiltered &&
    !!(await tx.matrixAssignment.findFirst({
      where: { ...key, assignmentId: row.manualAssignment, releasedAt: null },
    }));
  if (!manual && row.screening !== 'PASSED' && (cursor !== '0' || row.screening !== 'PENDING'))
    return 'SCREENING_REQUIRED';
  if (advancing && !newRound && row.profile.catalogCursor !== cursor) return 'POSITION_MISMATCH';
  return null;
}

export async function checkAccess(
  tx: Tx,
  organizationId: string,
  request: Request,
  advancing = false,
) {
  const code = await restrictionFor(tx, organizationId, request, advancing);
  if (code) denyRestriction(code);
}

// A contradictory verified identity must survive a 409, without replacing either binding.
async function bindProfile(tx: Tx, actor: DeviceContext, order: MatrixSourceOrder, page: Page) {
  const item = page.items[0];
  check('secUserId' in item && item.secUserId === (order.params as Body).secUserId);
  if (!('displayName' in item)) fail(400, 'INVALID_INPUT');
  const { platform, creatorUid, secUserId, displayName } = item;
  const { organizationId } = actor;
  const key = { organizationId, platform, creatorUid };
  const matches = await tx.matrixSourceCreator.findMany({
    where: { organizationId, platform, OR: [{ creatorUid }, { profile: { secUserId } }] },
    include: { profile: true },
  });
  if (matches.some((row) => row.blocked)) fail(403, 'CREATOR_BLOCKED');
  if (
    matches.some(
      (row) =>
        row.identityConflict ||
        row.creatorUid !== creatorUid ||
        (row.profile && row.profile.secUserId !== secUserId),
    )
  ) {
    await tx.matrixSourceCreator.updateMany({
      where: { organizationId, platform, creatorUid: { in: matches.map((row) => row.creatorUid) } },
      data: { identityConflict: true },
    });
    await tx.matrixSourceCreator.upsert({
      where: { organizationId_platform_creatorUid: key },
      create: { ...key, identityConflict: true },
      update: { identityConflict: true },
    });
    return 'IDENTITY_CONFLICT';
  }
  const meta = Object.fromEntries(
    ['handle', 'followers', 'avatar']
      .filter((k) => k in item)
      .map((k) => [k, (item as Body)[k] as string]),
  );
  await remember(
    tx,
    actor,
    { platform, creatorUid },
    'IMPORT',
    order.id,
    actor.tokenHash ? { kind: 'PROFILE', secUserId, orderId: order.id } : undefined,
  );
  await tx.matrixCatalogProfile.upsert({
    where: { organizationId_platform_creatorUid: key },
    create: { ...key, secUserId, displayName, ...meta },
    update: { displayName, ...meta },
  });
  return null;
}

// Only a clean, nonempty observation of the same interval in another batch
// covers a missing page. Preserve both original receipts, even after repair.
async function uncoveredGap(tx: Tx, order: MatrixSourceOrder, page: Page) {
  const { organizationId, accountId, endpoint, batchId } = order;
  const gaps = await tx.matrixSourceOrder.findMany({
    where: {
      organizationId,
      accountId,
      endpoint,
      params: { equals: order.params as Prisma.JsonObject },
      gapCoveredAt: null,
      page: { path: ['gap'], equals: true },
    },
    select: { id: true, position: true, page: true, pageHash: true, batchId: true },
  });
  const covered = gaps.filter(
    (g) =>
      g.batchId !== batchId &&
      g.pageHash === digest(g.page) &&
      digest(g.position) === digest(order.position) &&
      (!page.hasMore || digest((g.page as Body).nextPosition) === digest(page.nextPosition)),
  );
  if (!covered.length) return true;
  await tx.matrixSourceOrder.updateMany({
    where: { organizationId, id: { in: covered.map((g) => g.id) }, gapCoveredAt: null },
    data: { gapCoveredAt: new Date() },
  });
  return covered.length !== gaps.length;
}

async function appendCatalog(
  tx: Tx,
  actor: DeviceContext,
  order: MatrixSourceOrder,
  page: Page,
  displayNameSnapshot: string | null,
  indexes?: number[],
  repair?: () => Promise<void>,
) {
  const { organizationId, batchId } = order;
  const key = { organizationId, ...assignedCreator(order.params) };
  const where = { organizationId_platform_creatorUid: key };
  const row = await tx.matrixCatalogProfile.findUniqueOrThrow({ where });
  const items = page.items as ReturnType<typeof work>[];
  const workIds = items.map((item) => item.workId);
  const taken = await tx.matrixCatalogWork.findMany({
    where: { organizationId, platform: key.platform, workId: { in: workIds } },
    select: { workId: true, creatorUid: true },
  });
  if (taken.some((item) => item.creatorUid !== key.creatorUid)) return 'IDENTITY_CONFLICT';
  const seen = new Set(taken.map((item) => item.workId));
  const firstPage = row.catalogPages + 1;
  const data = items.flatMap((item, itemIndex) => {
    if (seen.has(item.workId)) return [];
    seen.add(item.workId);
    const { workId, title, episode, publishedAt, durationMs, mixId, ...details } = item;
    return [
      {
        ...key,
        workId,
        title,
        episode,
        publishedAt,
        durationMs,
        mixId,
        ...(Object.keys(details).length ? { details } : {}),
        firstPage,
        itemIndex: indexes?.[itemIndex] ?? itemIndex,
      },
    ];
  });
  if (!data.length && page.hasMore && (await repeatedCatalogPage(tx, order, seen)))
    return 'CATALOG_NO_PROGRESS';
  // A full page loop must leave a durable refusal even if the cursor also loops.
  await validateNext(tx, order, page, true);
  if (data.length) {
    await tx.matrixCatalogWork.createMany({ data });
    // Only this first observation may establish a catalog contribution. Never
    // let later focus, transfer or re-observation overwrite the discovery lead.
    if (actor.tokenHash)
      await tx.matrixDiscoveryWork.createMany({
        data: data.map(({ workId }) => ({
          ...key,
          workId,
          firstStationId: actor.workstationId,
          firstDisplayNameSnapshot: displayNameSnapshot,
          source: 'CATALOG',
        })),
        skipDuplicates: true,
      });
  }
  const sameBatch = row.catalogBatchId === batchId;
  const roundAdded = (sameBatch ? row.roundAdded : 0) + data.length;
  const roundPages = (sameBatch ? row.roundPages : 0) + 1;
  if (repair) await repair();
  const unresolved = await tx.matrixCatalogIssue.count({ where: { ...key, repairedAt: null } });
  const hasGap =
    row.hasGap && (unresolved > 0 || !items.length || (await uncoveredGap(tx, order, page)));
  const complete = !page.hasMore && !unresolved && !hasGap;
  const completion = !complete
    ? 'INCOMPLETE'
    : roundAdded || roundPages > 1
    ? 'COMPLETE'
    : firstPage === 1
    ? 'NO_VISIBLE'
    : 'NO_NEW';
  await tx.matrixCatalogProfile.update({
    where,
    data: {
      catalogBatchId: batchId,
      hasGap,
      roundAdded,
      roundPages,
      completion,
      ...(complete ? { lastCheckedAt: new Date() } : {}),
      catalogPages: firstPage,
      catalogCursor: page.hasMore ? (page.nextPosition.cursor as string) : null,
    },
  });
  return null;
}

// Hold the entire order, including a possible second execution. Never release
// its reservation or accept revised content after a definitive refusal.
export async function assertNotHeld(tx: Tx, order: MatrixSourceOrder) {
  if (order.endpoint !== catalog && order.endpoint !== profile) return;
  const { organizationId, id: orderId } = order;
  const dispute = await tx.matrixSourceConflict.findFirst({
    where: {
      organizationId,
      reference: orderId,
      code: { in: ['IDENTITY_CONFLICT', 'CATALOG_NO_PROGRESS'] },
    },
  });
  if (dispute) fail(409, dispute.code);
}

export async function applyCatalog(
  tx: Tx,
  actor: DeviceContext,
  order: MatrixSourceOrder,
  page: Page,
  displayNameSnapshot: string | null,
  indexes?: number[],
  repair?: () => Promise<void>,
) {
  if (order.endpoint !== catalog && order.endpoint !== profile) return null;
  const { organizationId, id: orderId } = order;
  const refusal =
    order.endpoint === profile
      ? await bindProfile(tx, actor, order, page)
      : await appendCatalog(tx, actor, order, page, displayNameSnapshot, indexes, repair);
  if (refusal)
    await tx.matrixSourceAttempt.updateMany({
      where: { organizationId, orderId, pageHash: null },
      data: { state: 'REVIEW' },
    });
  return refusal;
}

export async function catalogSnapshot(tx: Tx, organizationId: string) {
  check(typeof organizationId === 'string' && organizationId.trim().length > 0);
  const rows = await tx.matrixCatalogProfile.findMany({
    where: { organizationId, platform: 'douyin' },
    orderBy: { creatorUid: 'asc' },
    include: { creator: true, works: { orderBy: [{ firstPage: 'asc' }, { itemIndex: 'asc' }] } },
  });
  return rows.map(
    ({
      creatorUid: uid,
      secUserId,
      displayName,
      creator: { blocked, identityConflict, screening },
      catalogPages: pages,
      completion,
      catalogCursor,
      works,
    }) => ({
      uid,
      catalog: {
        secUserId,
        displayName,
        blocked: blocked || identityConflict,
        screening,
        status:
          pages === 0
            ? 'UNREAD'
            : catalogCursor === null && completion !== 'INCOMPLETE'
            ? 'COMPLETE'
            : 'INCOMPLETE',
        pages,
        // Prisma can read relations in separate statements. Do not include
        // later appends in the progress snapshot read above.
        items: works
          .filter((work) => work.firstPage <= pages)
          .map(({ workId, title, episode, publishedAt, durationMs, mixId }) => ({
            workId,
            title,
            episode,
            publishedAt: publishedAt?.toISOString() ?? null,
            durationMs,
            mixId,
          })),
      },
      nextPosition: catalogCursor === null ? null : { cursor: catalogCursor },
    }),
  );
}
