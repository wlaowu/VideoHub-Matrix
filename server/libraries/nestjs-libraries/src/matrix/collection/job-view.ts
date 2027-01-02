import type { Prisma } from '@prisma/client';
import { profile } from './input';
import { verifiedCharge } from './orders';

const str = (value: bigint | null | undefined) => value?.toString() ?? null;
function props(value: Prisma.JsonValue) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
export const jobFields = {
  requestId: true,
  workstationId: true,
  createdAt: true,
  orderId: true,
  displayNameSnapshot: true,
  order: {
    select: {
      workstationId: true,
      displayNameSnapshot: true,
      endpoint: true,
      position: true,
      params: true,
      acceptedExecution: true,
      page: true,
    },
  },
  attempt: {
    select: {
      executionId: true,
      displayNameSnapshot: true,
      state: true,
      generation: true,
      estimate: true,
      actual: true,
      chargedAt: true,
      chargeEvidence: true,
      receipts: {
        take: 1,
        orderBy: [{ createdAt: 'asc' }, { receiptId: 'asc' }],
        select: { evidence: true, confirmation: true, receiptId: true, createdAt: true },
      },
    },
  },
} satisfies Prisma.MatrixSourceRequestSelect;
export type JobRow = Prisma.MatrixSourceRequestGetPayload<{ select: typeof jobFields }>;
export function jobView(r: JobRow, admin: boolean) {
  const { attempt: a, order: o } = r;
  const result = a?.receipts[0];
  const evidence = props(result?.evidence),
    confirmation = props(result?.confirmation);
  const sent = !!a && !['READY', 'SUPERSEDED'].includes(a.state);
  const adopted =
    sent &&
    ((a.state === 'PAGE' && a.executionId === o.acceptedExecution) || a.state === 'LATE_PAGE');
  const fault =
    a?.state === 'SUPERSEDED'
      ? 'NOT_SENT'
      : confirmation.code ??
        (confirmation.reason === 'ALL_IDENTITIES_INVALID' ? confirmation.reason : evidence.error);
  const page = props(o.page);
  const mapped =
    o.endpoint === profile && Array.isArray(page.items) ? props(page.items[0]).creatorUid : null;
  const uid = props(o.params).creatorUid ?? mapped;
  const state =
    a?.state === 'SUPERSEDED'
      ? 'FAILED'
      : o.acceptedExecution
      ? 'CONFIRMED'
      : a?.state === 'READY' || a?.state === 'IN_FLIGHT' || !a
      ? 'PENDING'
      : evidence.outcome === 'ERROR'
      ? 'FAILED'
      : 'REVIEW';
  return {
    id: r.requestId,
    endpoint: o.endpoint,
    uid: typeof uid === 'string' ? uid : null,
    state,
    fault: typeof fault === 'string' ? fault : null,
    createdAt: r.createdAt.getTime(),
    estimatedUsdMicros: adopted && a.generation.endsWith(':priced') ? str(a.estimate) : null,
    ...(admin
      ? {
          orderId: r.orderId,
          workstationId: r.workstationId,
          station: a?.displayNameSnapshot ?? null,
          displayNameSnapshot: a?.displayNameSnapshot ?? null,
          requestDisplayNameSnapshot: r.displayNameSnapshot,
          orderWorkstationId: o.workstationId,
          orderDisplayNameSnapshot: o.displayNameSnapshot,
          executionId: a?.executionId ?? null,
          actualUsdMicros: sent ? str(verifiedCharge(a)) : null,
          sent,
        }
      : {}),
  };
}
