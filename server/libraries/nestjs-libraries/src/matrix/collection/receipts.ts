import { emptyPage, contradictsEmpty } from './empty-page';
import { scope, discoverySource, mappingRequired } from './provider';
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
import { remember, policy } from './creators';
import { conflict, verifiedCharge } from './orders';
import { lockAccount } from './limits';

@Injectable()
export class MatrixReceipts {
  constructor(private readonly devices: MatrixDevices) {}
  lookup(actor: DeviceContext, receiptId: string) {
    return this.devices.withDevice(actor, async (tx) => {
      if (actor.tokenHash)
        await scope(tx, (await policy(tx, actor.organizationId)).accountId, actor);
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
      const settings = actor.tokenHash ? await policy(tx, organizationId) : null;
      if (settings) await scope(tx, settings.accountId, actor);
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
      if (attempt?.state === 'READY' || attempt?.state === 'SUPERSEDED')
        fail(409, 'DISPATCH_REQUIRED');
      if (!attempt) fail(403, 'STATION_DENIED');
      if (
        ![
          'IN_FLIGHT',
          'TIMEOUT_UNKNOWN',
          'REVIEW',
          'PAGE',
          'EVIDENCE',
          'EMPTY_PAGE',
          'LATE_PAGE',
        ].includes(attempt.state)
      )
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
        !(settings && (await mappingRequired(tx, organizationId, order.endpoint, order.params))) &&
        (!settings ||
          (order.policyVersion === settings.version &&
            order.batchId === settings.batchId &&
            order.accountId === settings.accountId)) &&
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
          const timeout =
            active && error === 'READ_TIMEOUT' && (!settings || body.outcome === 'UNKNOWN');
          await tx.matrixSourceAttempt.update({
            where: { executionId },
            data: {
              state: timeout ? 'TIMEOUT_UNKNOWN' : 'REVIEW',
              timedOutAt: timeout ? new Date() : null,
            },
          });
        }
      } else {
        const page = pageData(body, order.endpoint, !!settings);
        if (
          settings &&
          !page.items.length &&
          page.hasMore &&
          (order.endpoint === catalog || order.endpoint === 'mock.creator.page')
        )
          return emptyPage(tx, order, attempt, body, inputHash, !!active);
        const late =
          settings &&
          !active &&
          order.acceptedExecution &&
          order.acceptedExecution !== executionId &&
          (await tx.matrixTikHubRecovery.findUnique({
            where: { organizationId_orderId: { organizationId, orderId } },
          }));
        const estimate = settings
          ? (active || late) && attempt.generation.endsWith(':priced')
            ? attempt.price
            : null
          : attempt.price;
        if (settings && order.endpoint === discovery) {
          const source = discoverySource((order.params as Body).query as string);
          if (page.items.some((item) => !('source' in item) || item.source !== source))
            fail(400, 'INVALID_INPUT');
        }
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
          if (
            active &&
            settings &&
            page.hasMore &&
            page.items.length &&
            (order.endpoint === catalog || order.endpoint === 'mock.creator.page') &&
            (await contradictsEmpty(tx, executionId, page.nextPosition))
          ) {
            // A nonempty response can also contradict the first empty successor.
            // Retain both receipts without treating the retry as a canonical page.
            await conflict(tx, organizationId, orderId, 'SUCCESSOR_CONFLICT', inputHash);
            await tx.matrixSourceAttempt.update({
              where: { executionId },
              data: { state: 'REVIEW', pageHash },
            });
            confirmation = { ...base, result: 'ACK', billing: 'REVIEW' };
            await tx.matrixSourceReceipt.create({
              data: {
                ...id,
                executionId,
                inputHash,
                pageHash,
                evidence: storeCursor(body as Prisma.InputJsonObject),
                confirmation,
              },
            });
            return confirmation;
          }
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
            if (settings && attempt.keyVersion === account.keyVersion) {
              // Only an accepted page after the deadline restarts backoff. An old
              // in-flight reply must not shorten a new waiting period.
              await tx.matrixSourceAlert.updateMany({
                where: {
                  accountId: account.id,
                  scope: { in: ['account', order.endpoint] },
                  reason: '429',
                  resolvedAt: null,
                  until: { lte: attempt.createdAt },
                },
                data: { resolvedAt: new Date() },
              });
            }
            const accepted = await tx.matrixSourceOrder.updateMany({
              where: { organizationId, id: orderId, acceptedExecution: null },
              data: { page: storeCursor(page), pageHash, acceptedExecution: executionId },
            });
            if (accepted.count !== 1) fail(409, 'RECEIPT_CONFLICT');
            if (settings)
              await tx.matrixSourceAttempt.updateMany({
                where: { orderId, state: 'READY' },
                data: { state: 'SUPERSEDED' },
              });
            if (order.endpoint === discovery) {
              for (const item of page.items)
                if ('creatorUid' in item) await remember(tx, actor, item, item.source, orderId);
            }
            confirmation = {
              ...base,
              result: 'ACK',
              billing: verifiedCharge(attempt) === null ? 'ESTIMATED' : 'CHARGED',
              estimatedUsdMicros: estimate?.toString() ?? null,
              nextPosition: page.nextPosition,
            };
          }
          await tx.matrixSourceAttempt.update({
            where: { executionId },
            data: {
              pageHash,
              state: active ? 'PAGE' : late ? 'LATE_PAGE' : 'EVIDENCE',
              reserved: BigInt(0),
              estimate,
            },
          });
          if (
            (active || (current && order.acceptedExecution)) &&
            !(await tx.matrixSourceAttempt.count({
              where: { orderId, pageHash: null, actual: null, state: { not: 'SUPERSEDED' } },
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
