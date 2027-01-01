import { Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { MatrixDevices, MatrixDevicesModule, stationName } from '../devices';

export const recoveryLimits = Object.freeze({
  waitMs: 300_000,
  maxAdditionalAttempts: 1,
  maxOrderExtraUsdMicros: 10_000,
  maxAccountDailyExtraUsdMicros: 1_000_000,
});

// A shared billing account must use a single day boundary, independent of the requesting machine.
const day = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const recoveryDay = (at: Date) => day.format(at);

type Eligibility = {
  timedOutAt: Date;
  usedAttempts: number;
  upperUsdMicros: string;
  accountUsedUsdMicros: number;
};

export function evaluateRecovery(input: Eligibility, now: Date) {
  const { timedOutAt, usedAttempts, upperUsdMicros, accountUsedUsdMicros } = input;
  if (
    !(timedOutAt instanceof Date) ||
    !Number.isFinite(timedOutAt.getTime()) ||
    !Number.isFinite(now.getTime()) ||
    !Number.isSafeInteger(usedAttempts) ||
    usedAttempts < 0 ||
    !Number.isSafeInteger(accountUsedUsdMicros) ||
    accountUsedUsdMicros < 0 ||
    typeof upperUsdMicros !== 'string' ||
    !/^[1-9][0-9]{0,14}$/.test(upperUsdMicros)
  )
    return 'INVALID';
  const amount = Number(upperUsdMicros);
  if (
    usedAttempts >= recoveryLimits.maxAdditionalAttempts ||
    amount > recoveryLimits.maxOrderExtraUsdMicros
  )
    return 'ORDER_LIMIT';
  if (now.getTime() - timedOutAt.getTime() < recoveryLimits.waitMs) return 'WAIT';
  if (amount > recoveryLimits.maxAccountDailyExtraUsdMicros - accountUsedUsdMicros)
    return 'ACCOUNT_LIMIT';
  return 'ELIGIBLE';
}

type Tx = Prisma.TransactionClient;
type Session = {
  organizationId: string;
  workstationId: string;
  sessionId: string;
};
type Request = {
  version: 1;
  orderId: string;
  previousExecutionId: string;
  requestId: string;
  reason: 'READ_TIMEOUT';
};
type Scope = { kind: 'discovery' } | { kind: 'assigned'; platform: string; creatorUid: string };
type Source = {
  organizationId: string;
  orderId: string;
  executionId: string;
  scope: Scope;
  operation: 'TIKHUB_READ';
  state: 'TIMEOUT_UNKNOWN' | 'RESULT_AVAILABLE' | 'IN_FLIGHT' | 'BLOCKED';
  timedOutAt: Date;
  lookupComplete: boolean;
  accountId: string;
  keyVersion: string;
  upperUsdMicros: string;
};

// Internal DB adapter only. Load the frozen query and server timestamp under the original
// order lock. No client-supplied prices, account, clock, eligibility or network I/O here.
export interface RecoveryLedger {
  loadForUpdate(tx: Tx, session: Session, orderId: string): Promise<Source | null>;
  // Recheck the original scope, query, rates, pause state and ordinary daily/monthly
  // budgets. Reserve the new execution without releasing the previous one, or return false.
  reserveExecution(tx: Tx, source: Source, executionId: string, session: Session): Promise<boolean>;
}

class Refused extends Error {
  constructor(readonly reason: 'ACCOUNT_LIMIT' | 'POLICY_DENIED') {
    super(reason);
  }
}

const valid = (id: unknown) => typeof id === 'string' && id.trim().length > 0 && id.length <= 256;
const hold = (reason: string) => ({
  version: 1,
  decision: 'REVIEW' as const,
  reason,
});

@Injectable()
export class MatrixRecovery {
  constructor(private readonly devices: MatrixDevices) {}

  // Paired read retries use the same unique ledger as the legacy adapter.
  // The caller holds the organization and account locks and has rechecked the
  // current attempt. No daily counter or monetary reservation under DEC-010.
  async recordPaired(
    tx: Tx,
    claim: Pick<
      Prisma.MatrixTikHubRecoveryUncheckedCreateInput,
      | 'organizationId'
      | 'orderId'
      | 'previousExecutionId'
      | 'requestId'
      | 'workstationId'
      | 'accountId'
      | 'timedOutAt'
    >,
  ) {
    const grantedAt = new Date();
    const executionId = randomUUID();
    await tx.matrixTikHubRecovery.create({
      data: {
        ...claim,
        displayNameSnapshot: await stationName(tx, claim.organizationId, claim.workstationId),
        executionId,
        grantedAt,
        budgetDate: recoveryDay(grantedAt),
        upperUsdMicros: 0,
      },
    });
    return executionId;
  }

  // assignmentId, when present, comes from the active task context. The original
  // order must independently match that scope. A missing assignment cannot downgrade it.
  async authorize(
    session: Session,
    request: Request,
    ledger: RecoveryLedger,
    assignmentId?: string,
  ) {
    if (
      request?.version !== 1 ||
      request.reason !== 'READ_TIMEOUT' ||
      ![request.orderId, request.previousExecutionId, request.requestId].every(valid) ||
      Object.keys(request).some(
        (k) => !['version', 'orderId', 'previousExecutionId', 'requestId', 'reason'].includes(k),
      )
    )
      return hold('INVALID');
    try {
      const apply = async (tx: Tx, creator?: { platform: string; creatorUid: string }) => {
        const source = await ledger.loadForUpdate(tx, session, request.orderId);
        if (
          !source ||
          source.organizationId !== session.organizationId ||
          source.orderId !== request.orderId ||
          source.executionId !== request.previousExecutionId ||
          source.operation !== 'TIKHUB_READ' ||
          !valid(source.accountId) ||
          !valid(source.keyVersion)
        )
          return hold('MISMATCH');
        if (
          creator
            ? source.scope?.kind !== 'assigned' ||
              creator.platform !== source.scope.platform ||
              creator.creatorUid !== source.scope.creatorUid
            : source.scope?.kind !== 'discovery'
        )
          return hold('MISMATCH');
        if (source.state === 'RESULT_AVAILABLE') return { version: 1, decision: 'REUSE' as const };
        if (source.state !== 'TIMEOUT_UNKNOWN' || source.lookupComplete !== true)
          return hold('NOT_READY');

        const { organizationId, workstationId } = session;
        const { orderId, requestId, previousExecutionId } = request;
        const { accountId, keyVersion, upperUsdMicros, timedOutAt } = source;
        const prior = await tx.matrixTikHubRecovery.findFirst({
          where: {
            organizationId,
            OR: [{ orderId }, { previousExecutionId }, { workstationId, requestId }],
          },
          select: { executionId: true },
        });
        const now = new Date();
        const budgetDate = recoveryDay(now);
        const eligibility = evaluateRecovery(
          {
            timedOutAt,
            upperUsdMicros,
            usedAttempts: prior ? 1 : 0,
            accountUsedUsdMicros: 0,
          },
          now,
        );
        if (eligibility === 'WAIT')
          return {
            version: 1,
            decision: 'WAIT' as const,
            retryAt: new Date(timedOutAt.getTime() + recoveryLimits.waitMs).toISOString(),
          };
        if (eligibility !== 'ELIGIBLE') return hold(eligibility);

        // Atomic increment also serializes concurrent grants in different matrices.
        // Throwing rolls back both the counter and the original ledger transaction.
        const amount = Number(upperUsdMicros);
        const counter = await tx.matrixTikHubRecoveryDay.upsert({
          where: { accountId_budgetDate: { accountId, budgetDate } },
          create: { accountId, budgetDate, usedUsdMicros: amount },
          update: { usedUsdMicros: { increment: amount } },
        });
        if (counter.usedUsdMicros > recoveryLimits.maxAccountDailyExtraUsdMicros)
          throw new Refused('ACCOUNT_LIMIT');

        const executionId = randomUUID();
        const reserved = await ledger.reserveExecution(tx, source, executionId, session);
        if (reserved !== true) throw new Refused('POLICY_DENIED');
        await tx.matrixTikHubRecovery.create({
          data: {
            organizationId,
            displayNameSnapshot: await stationName(tx, organizationId, workstationId),
            orderId,
            requestId,
            executionId,
            previousExecutionId,
            workstationId,
            accountId,
            budgetDate,
            upperUsdMicros: amount,
            timedOutAt,
            grantedAt: now,
          },
        });
        return {
          version: 1,
          decision: 'GRANTED' as const,
          requestId,
          orderId,
          previousExecutionId,
          executionId,
          keyVersion,
          reservedUsdMicros: upperUsdMicros,
          recoveryNumber: 1,
        };
      };
      return assignmentId === undefined
        ? await this.devices.withStation(session, apply)
        : await this.devices.withAssignment(session, assignmentId, apply);
    } catch (error) {
      if (error instanceof Refused) return hold(error.reason);
      throw error;
    }
  }
}

@Module({
  imports: [MatrixDevicesModule],
  providers: [MatrixRecovery],
  exports: [MatrixRecovery],
})
export class MatrixRecoveryModule {}
