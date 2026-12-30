import { Injectable } from '@nestjs/common';
import { type MatrixSourceAccount, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixDevices } from '../devices';
import { requireCurrent, type MatrixSession } from '../session';
import { fail, type Tx, profile } from './input';
import { compatible, type Provider, type Station } from './provider';
import { policy } from './creators';
import { verifiedCharge } from './orders';

const windowSize = 100;
const str = (value: bigint | null | undefined) => value?.toString() ?? null;
function props(value: Prisma.JsonValue) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function settings(account: MatrixSourceAccount) {
  const balance = account.balance;
  return {
    balanceUsdMicros: str(balance),
    checkedAt: account.checkedAt?.getTime() ?? null,
    lastSuccess: account.lastSuccess?.getTime() ?? null,
    warning:
      balance === null
        ? 'UNKNOWN'
        : balance <= BigInt(0)
        ? 'EMPTY'
        : balance < BigInt(3000000)
        ? 'CRITICAL'
        : balance < BigInt(10000000)
        ? 'LOW'
        : 'NORMAL',
    paused: account.paused,
    accountRate: account.accountRate,
    endpointRate: account.endpointRate,
  };
}
async function projection(tx: Tx, organizationId: string, workstationId?: string) {
  const admin = !workstationId;
  const rows = await tx.matrixSourceCreator.findMany({
    where: { organizationId, platform: 'douyin' },
    take: windowSize + 1,
    orderBy: [{ lastSeen: 'desc' }, { creatorUid: 'asc' }],
    include: { profile: true, sources: { distinct: ['source'], select: { source: true } } },
  });
  const uids = rows.slice(0, windowSize).map((row) => row.creatorUid);
  const active = await tx.matrixAssignment.findMany({
    where: {
      organizationId,
      platform: 'douyin',
      releasedAt: null,
      ...(admin
        ? { creatorUid: { in: uids } }
        : { OR: [{ workstationId }, { creatorUid: { in: uids } }] }),
    },
    select: {
      assignmentId: true,
      creatorUid: true,
      workstationId: true,
      workstation: { select: { binding: { select: { deviceName: true } } } },
    },
  });
  const owners = new Map(active.map((a) => [a.creatorUid, a]));
  const own = active
    .filter((a) => admin || a.workstationId === workstationId)
    .map((a) => a.assignmentId);
  const requests = await tx.matrixSourceRequest.findMany({
    where: {
      organizationId,
      ...(admin
        ? { attempt: { isNot: null } }
        : { workstationId, OR: [{ assignmentId: null }, { assignmentId: { in: own } }] }),
    },
    orderBy: [{ createdAt: 'desc' }, { requestId: 'asc' }, { workstationId: 'asc' }],
    take: windowSize + 1,
    select: {
      requestId: true,
      workstationId: true,
      createdAt: true,
      orderId: true,
      workstation: { select: { binding: { select: { deviceName: true } } } },
      order: { select: { endpoint: true, params: true, acceptedExecution: true, page: true } },
      attempt: {
        select: {
          executionId: true,
          state: true,
          generation: true,
          estimate: true,
          actual: true,
          chargedAt: true,
          chargeEvidence: true,
          receipts: {
            take: 1,
            orderBy: { createdAt: 'asc' },
            select: { evidence: true, confirmation: true },
          },
        },
      },
    },
  });
  let truncated = rows.length > windowSize || requests.length > windowSize;
  const details = await tx.matrixCatalogProfile.findMany({
    where: {
      organizationId,
      platform: 'douyin',
      creatorUid: {
        in: rows
          .slice(0, windowSize)
          .filter(
            (row) =>
              admin ||
              (owners.get(row.creatorUid)?.workstationId === workstationId &&
                !row.blocked &&
                !row.identityConflict &&
                ['PENDING', 'PASSED'].includes(row.screening)),
          )
          .map((row) => row.creatorUid),
      },
    },
    select: {
      creatorUid: true,
      _count: { select: { works: true } },
      works: {
        take: 21,
        orderBy: [{ firstPage: 'asc' }, { itemIndex: 'asc' }],
        select: {
          workId: true,
          title: true,
          episode: true,
          publishedAt: true,
          durationMs: true,
          mixId: true,
        },
      },
    },
  });
  const items = new Map(details.map((r) => [r.creatorUid, r.works]));
  const workCounts = new Map(details.map((r) => [r.creatorUid, r._count.works]));
  const totals = !uids.length
    ? []
    : await tx.$queryRaw<{ uid: string; total: number }[]>`
 SELECT "params"->>'creatorUid' as uid, COUNT(*)::int as total FROM "MatrixSourceOrder"
 WHERE "organizationId"=${organizationId} AND "acceptedExecution" IS NOT NULL
 AND "params"->>'creatorUid' IN (${Prisma.join(uids)}) GROUP BY 1`;
  const counts = new Map(totals.map((r) => [r.uid, r.total]));
  const creators = rows.slice(0, windowSize).map((row) => {
    const uid = row.creatorUid,
      owner = owners.get(uid),
      p = row.profile;
    const mine = admin || owner?.workstationId === workstationId;
    const blocked =
      row.blocked || row.identityConflict || !['PENDING', 'PASSED'].includes(row.screening);
    const works = items.get(uid) ?? [];
    if (works.length > 20) truncated = true;
    return {
      uid,
      owner: owner?.workstation.binding?.deviceName ?? null,
      workstationId: owner?.workstationId ?? null,
      assignmentId: mine ? owner?.assignmentId ?? null : null,
      sources: row.sources.map((s) => s.source).sort(),
      lastSeen: row.lastSeen.getTime(),
      completed: counts.get(uid) ?? 0,
      ...(p
        ? {
            catalog: {
              secUserId: p.secUserId,
              displayName: p.displayName,
              blocked,
              screening: row.screening === 'PASSED' ? 'PASSED' : 'PENDING',
              status:
                p.catalogPages === 0
                  ? 'UNREAD'
                  : p.catalogCursor === null
                  ? 'COMPLETE'
                  : 'INCOMPLETE',
              pages: p.catalogPages,
              ...(admin ? { total: workCounts.get(uid) ?? 0 } : {}),
              items: works
                .slice(0, 20)
                .map((work) => ({ ...work, publishedAt: work.publishedAt.toISOString() })),
            },
          }
        : {}),
      nextPosition:
        mine && !blocked && p?.catalogCursor != null ? { cursor: p.catalogCursor } : null,
    };
  });
  const jobs = requests.slice(0, windowSize).map((r) => {
    const { attempt: a, order: o } = r;
    const result = a?.receipts[0];
    const evidence = props(result?.evidence),
      confirmation = props(result?.confirmation);
    const sent = !!a && !['READY', 'SUPERSEDED'].includes(a.state);
    const adopted = sent && a.state === 'PAGE' && a.executionId === o.acceptedExecution;
    const fault = a?.state === 'SUPERSEDED' ? 'NOT_SENT' : confirmation.code ?? evidence.error;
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
            station: r.workstation.binding?.deviceName ?? null,
            executionId: a?.executionId ?? null,
            actualUsdMicros: sent ? str(verifiedCharge(a)) : null,
            sent,
          }
        : {}),
    };
  });
  return { creators, jobs, truncated };
}

@Injectable()
export class CollectionWorkspace {
  constructor(private readonly devices: MatrixDevices, private readonly db: PrismaService) {}
  station(actor: Station) {
    return this.devices.withDevice(actor, async (tx) => {
      const p = await policy(tx, actor.organizationId);
      const a = await tx.matrixSourceAccount.findUniqueOrThrow({ where: { id: p.accountId } });
      const provider = actor.provider ?? 'disabled';
      if (provider !== 'disabled' && !(await compatible(tx, a.id, provider)))
        fail(409, 'POLICY_CHANGED');
      const content =
        provider === 'disabled'
          ? { creators: [], jobs: [], truncated: false }
          : await projection(tx, actor.organizationId, actor.workstationId);
      return {
        version: 1,
        workstationId: actor.workstationId,
        provider,
        policyVersion: p.version,
        batchId: p.batchId,
        keyVersion: a.keyVersion,
        ...content,
      };
    });
  }
  admin(actor: MatrixSession, provider: Provider) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor, true);
      const organizationId = actor.orgId;
      const policy = await tx.matrixSourcePolicy.findUnique({
        where: { organizationId },
        include: { account: true },
      });
      const mismatch =
        !!policy && provider !== 'disabled' && !(await compatible(tx, policy.accountId, provider));
      if (!policy || mismatch || provider === 'disabled')
        return {
          version: 1,
          provider,
          configuration: !policy ? 'UNCONFIGURED' : mismatch ? 'MISMATCH' : 'DISABLED',
          creators: [],
          jobs: [],
          alerts: [],
          truncated: false,
          stats: null,
          account: null,
        };
      const content = await projection(tx, organizationId);
      const sent = { organizationId, state: { notIn: ['READY', 'SUPERSEDED'] } };
      const dispatched = await tx.matrixSourceAttempt.count({ where: sent });
      const estimated = await tx.matrixSourceAttempt.aggregate({
        where: { organizationId, state: 'PAGE', generation: { endsWith: ':priced' } },
        _sum: { estimate: true },
      });
      const actual = await tx.matrixSourceAttempt.aggregate({
        where: { ...sent, chargedAt: { not: null }, chargeEvidence: { not: '' } },
        _sum: { actual: true },
      });
      const alerts = await tx.matrixSourceAlert.findMany({
        where: {
          accountId: policy.accountId,
          blocking: true,
          resolvedAt: null,
          OR: [{ until: null }, { until: { gt: new Date() } }],
        },
        take: 100,
        select: { scope: true, reason: true, until: true },
      });
      return {
        version: 1,
        provider,
        configuration: 'READY',
        policyVersion: policy.version,
        batchId: policy.batchId,
        keyVersion: policy.account.keyVersion,
        account: settings(policy.account),
        alerts,
        stats: {
          dispatched,
          estimatedUsdMicros: str(estimated._sum.estimate),
          actualUsdMicros: str(actual._sum.actual),
        },
        ...content,
      };
    });
  }
}
