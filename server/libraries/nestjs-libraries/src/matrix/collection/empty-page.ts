import type { MatrixSourceAttempt, MatrixSourceOrder, Prisma } from '@prisma/client';
import { assignedCreator, catalog, digest, fail, type Body, type Tx } from './input';
import { validateNext } from './pagination';

// Empty non-final pages are evidence, never successful catalog coverage. Only
// two matching successors on distinct executions permit crossing a single gap.
export async function contradictsEmpty(tx: Tx, executionId: string, nextPosition: unknown) {
  const retry = await tx.matrixTikHubRecovery.findUnique({ where: { executionId } });
  if (!retry) return false;
  const first = await tx.matrixSourceAttempt.findUniqueOrThrow({
    where: { executionId: retry.previousExecutionId },
  });
  return (
    first.state === 'EMPTY_PAGE' &&
    first.pageHash !== digest({ items: [], hasMore: true, nextPosition })
  );
}
export async function emptyPage(
  tx: Tx,
  order: MatrixSourceOrder,
  attempt: MatrixSourceAttempt,
  body: Body,
  inputHash: string,
  active: boolean,
  displayNameSnapshot: string | null,
) {
  const { organizationId, id: orderId } = order;
  const { executionId } = attempt;
  const receiptId = body.receiptId as string;
  const page = {
    items: [],
    hasMore: true,
    nextPosition: body.nextPosition as Prisma.InputJsonObject,
  };
  const pageHash = digest(page);
  if (attempt.pageHash && attempt.pageHash !== pageHash) fail(409, 'RECEIPT_CONFLICT');
  await validateNext(tx, order, page, active && !attempt.pageHash);
  const base = { version: 1, orderId, executionId, receiptId };
  let confirmation: Prisma.InputJsonObject = { ...base, result: 'EVIDENCE_ONLY' };
  if (!attempt.pageHash) {
    const key = { organizationId_orderId: { organizationId, orderId } };
    const retry = await tx.matrixTikHubRecovery.findUnique({ where: key });
    let state = 'EVIDENCE';
    if (active && attempt.state === 'IN_FLIGHT') {
      confirmation = { ...base, result: 'ACK', billing: 'REVIEW' };
      state = 'EMPTY_PAGE';
      if (retry?.executionId === executionId) {
        const first = await tx.matrixSourceAttempt.findUniqueOrThrow({
          where: { executionId: retry.previousExecutionId },
        });
        state = 'REVIEW';
        if (first.state === 'EMPTY_PAGE' && first.pageHash === pageHash) {
          const previous = await tx.matrixSourceOrder.findFirst({
            where: {
              organizationId,
              accountId: order.accountId,
              batchId: order.batchId,
              endpoint: order.endpoint,
              params: { equals: order.params as Prisma.JsonObject },
              page: { path: ['nextPosition'], equals: order.position as Prisma.JsonObject },
            },
          });
          const stop = (previous?.page as Body)?.gap === true;
          const evidence = { ...page, gap: true, stop };
          await tx.matrixSourceOrder.update({
            where: { id: orderId },
            // Both executions returned this page. Block retries in this batch,
            // but let the next authorized batch verify the missing interval.
            data: { page: evidence, pageHash: digest(evidence), activeKey: null },
          });
          if (order.endpoint === catalog) {
            await tx.matrixCatalogProfile.update({
              where: {
                organizationId_platform_creatorUid: {
                  organizationId,
                  ...assignedCreator(order.params),
                },
              },
              data: {
                catalogBatchId: order.batchId,
                hasGap: true,
                completion: 'INCOMPLETE',
                ...(stop ? {} : { catalogCursor: page.nextPosition.cursor as string }),
              },
            });
          }
          confirmation = {
            ...confirmation,
            gap: true,
            nextPosition: stop ? null : page.nextPosition,
          };
        } else if (first.state === 'EMPTY_PAGE') {
          await tx.matrixSourceConflict.create({
            data: { organizationId, reference: orderId, code: 'SUCCESSOR_CONFLICT', inputHash },
          });
        }
      }
    }
    await tx.matrixSourceAttempt.update({
      where: { executionId },
      data: {
        state,
        pageHash,
        timedOutAt: state === 'EMPTY_PAGE' ? new Date() : attempt.timedOutAt,
      },
    });
  }
  await tx.matrixSourceReceipt.create({
    data: {
      organizationId,
      workstationId: attempt.workstationId,
      displayNameSnapshot,
      receiptId,
      executionId,
      inputHash,
      pageHash,
      evidence: body as Prisma.InputJsonObject,
      confirmation,
    },
  });
  return confirmation;
}
