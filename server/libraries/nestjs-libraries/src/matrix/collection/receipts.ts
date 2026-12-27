import { applyCatalog, assertNotHeld, restrictionFor } from './catalog';
import { validateNext, loadCursor, storeCursor } from './pagination';
import { providerFault } from './alerts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MatrixDevices, type DeviceContext } from '../devices';
import {
  type Body,
  assignedCreator,
  catalog,
  digest,
  discovery,
  fail,
  identifier,
  pageData,
  receipt,
} from './input';
import { remember } from './creators';
import { conflict } from './orders';
import { lockAccount } from './limits';

@Injectable()
export class MatrixReceipts {
  constructor(private readonly devices: MatrixDevices) {}
  lookup(actor: DeviceContext, receiptId: string) {
    return this.devices.withDevice(actor, async (tx) => {
      const row = await tx.matrixSourceReceipt.findUnique({
        where: {
          organizationId_receiptId: {
            organizationId: actor.organizationId,
            receiptId: identifier(receiptId),
          },
        },
        include: { attempt: true },
      });
      if (!row) fail(404, 'NOT_FOUND');
      if (row.attempt.workstationId !== actor.workstationId) fail(403, 'STATION_DENIED');
      const confirmation = loadCursor(row.confirmation);
      if (typeof confirmation.code === 'string') fail(409, confirmation.code);
      return {
        ...confirmation,
        ...(row.pageHash ? { pageSha256: row.pageHash } : {}),
      };
    });
  }
  save(actor: DeviceContext, body: Body) {
    const { requestId, orderId, executionId, receiptId, error } = receipt(body);
    const inputHash = digest(body);
    const { organizationId, workstationId } = actor;
    return this.devices.withDevice(actor, async (tx) => {
      const id = { organizationId, receiptId };
      const saved = await tx.matrixSourceReceipt.findUnique({
        where: { organizationId_receiptId: id },
        include: { attempt: true },
      });
      if (saved) {
        if (saved.attempt.workstationId !== workstationId) fail(403, 'STATION_DENIED');
        if (saved.inputHash !== inputHash)
          return conflict(tx, organizationId, receiptId, 'RECEIPT_CONFLICT', inputHash);
        return loadCursor(saved.confirmation);
      }
      const order = await tx.matrixSourceOrder.findFirst({
        where: { organizationId, id: orderId },
      });
      if (!order) fail(403, 'STATION_DENIED');
      const account = await lockAccount(tx, order.accountId);
      const attempt = await tx.matrixSourceAttempt.findFirst({
        where: { organizationId, workstationId, requestId, orderId, executionId },
        include: { request: true },
      });
      if (!attempt) fail(403, 'STATION_DENIED');
      if (!['IN_FLIGHT', 'TIMEOUT_UNKNOWN', 'REVIEW', 'PAGE', 'EVIDENCE'].includes(attempt.state))
        return conflict(tx, organizationId, receiptId, 'RECEIPT_CONFLICT', inputHash);
      await assertNotHeld(tx, order);
      const { assignmentId } = attempt.request;
      const current =
        !assignmentId ||
        (await tx.matrixAssignment.findFirst({
          where: {
            organizationId,
            workstationId,
            assignmentId,
            releasedAt: null,
            ...assignedCreator(order.params),
          },
        }));
      const active =
        current &&
        !order.acceptedExecution &&
        !(await restrictionFor(tx, organizationId, order, true));
      const base = { version: 1, orderId, executionId, receiptId };
      let confirmation: Prisma.InputJsonObject = { ...base, result: 'EVIDENCE_ONLY' };
      let pageHash: string | null = null;
      if (error) {
        // After the first outcome, a later fault is evidence only. Never undo a page
        // or restart the timeout clock.
        if (attempt.state === 'IN_FLIGHT') {
          // An obsolete assignment or a rotated key cannot block unrelated work.
          if (active) confirmation = { ...base, result: 'ACK', billing: 'REVIEW' };
          if (active && (error !== '401' || account.keyVersion === attempt.keyVersion))
            await providerFault(
              tx,
              order.accountId,
              order.endpoint,
              error,
              body,
              orderId,
              attempt.number,
            );
          const timeout = active && error === 'READ_TIMEOUT';
          await tx.matrixSourceAttempt.update({
            where: { executionId },
            data: {
              state: timeout ? 'TIMEOUT_UNKNOWN' : 'REVIEW',
              timedOutAt: timeout ? new Date() : null,
            },
          });
        }
      } else {
        const page = pageData(body, order.endpoint);
        pageHash = digest(page);
        if (attempt.pageHash) {
          // A new receipt for the same result cannot move the cursor or charge again.
          const original = await tx.matrixSourceReceipt.findFirstOrThrow({
            where: { organizationId, executionId, pageHash: attempt.pageHash },
          });
          if (digest({ ...body, receiptId: original.receiptId }) !== original.inputHash)
            return conflict(tx, organizationId, receiptId, 'RECEIPT_CONFLICT', inputHash);
        } else {
          // Active catalog pages validate the cursor after checking for a complete page loop.
          if (!active || order.endpoint !== catalog) await validateNext(tx, order, page, !!active);
          if (active) {
            const refusal = await applyCatalog(tx, actor, order, page);
            if (refusal) {
              // Keep rejected evidence separate from confirmed pages and their fee estimates.
              const response = await conflict(tx, organizationId, orderId, refusal, inputHash);
              await tx.matrixSourceReceipt.create({
                data: {
                  ...id,
                  executionId,
                  inputHash,
                  pageHash,
                  evidence: storeCursor(body as Prisma.InputJsonObject),
                  confirmation: response,
                },
              });
              return response;
            }
            const accepted = await tx.matrixSourceOrder.updateMany({
              where: { organizationId, id: orderId, acceptedExecution: null },
              data: { page: storeCursor(page), pageHash, acceptedExecution: executionId },
            });
            if (accepted.count !== 1) fail(409, 'RECEIPT_CONFLICT');
            if (order.endpoint === discovery) {
              for (const item of page.items)
                if ('creatorUid' in item) await remember(tx, actor, item, item.source, orderId);
            }
            confirmation = {
              ...base,
              result: 'ACK',
              billing: attempt.actual === null ? 'ESTIMATED' : 'CHARGED',
              estimatedUsdMicros: attempt.price.toString(),
              nextPosition: page.nextPosition,
            };
          }
          await tx.matrixSourceAttempt.update({
            where: { executionId },
            data: {
              pageHash,
              state: active ? 'PAGE' : 'EVIDENCE',
              reserved: BigInt(0),
              estimate: attempt.price,
            },
          });
          if (
            (active || (current && order.acceptedExecution)) &&
            !(await tx.matrixSourceAttempt.count({
              where: { orderId, pageHash: null, actual: null },
            }))
          )
            await tx.matrixSourceOrder.update({
              where: { id: orderId },
              data: { activeKey: null },
            });
        }
      }
      await tx.matrixSourceReceipt.create({
        data: {
          ...id,
          executionId,
          inputHash,
          pageHash,
          evidence: storeCursor(body as Prisma.InputJsonObject),
          confirmation: storeCursor(confirmation),
        },
      });
      return confirmation;
    });
  }
}
