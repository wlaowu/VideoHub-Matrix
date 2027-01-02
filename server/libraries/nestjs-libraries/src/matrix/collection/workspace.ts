import { balanceWarning } from './monitor';
import { Injectable } from '@nestjs/common';
import type { MatrixSourceAccount } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixDevices } from '../devices';
import { requireCurrent, type MatrixSession } from '../session';
import { fail, type Tx, type Body } from './input';
import { compatible, type Provider, type Station } from './provider';
import { liveSnapshot } from './limits';
import { scope } from './provider';
import { policy } from './creators';
import { readSettings, saveSettings, usable } from './admin-settings';
import { creatorView, creatorPage, workPage, windowSize } from './creator-view';
import { jobFields, jobView } from './job-view';
import { historyPage } from './history';

const str = (value: bigint | null | undefined) => value?.toString() ?? null;
function settings(account: MatrixSourceAccount) {
  const balance = account.balance;
  return {
    balanceUsdMicros: str(balance),
    checkedAt: account.checkedAt?.getTime() ?? null,
    lastSuccess: account.lastSuccess?.getTime() ?? null,
    warning: balanceWarning(balance),
    paused: account.paused,
    accountRate: account.accountRate,
    endpointRate: account.endpointRate,
  };
}
async function projection(tx: Tx, organizationId: string, workstationId?: string) {
  const admin = !workstationId;
  const { creators, own, truncated } = await creatorView(tx, organizationId, workstationId);
  const requests = await tx.matrixSourceRequest.findMany({
    where: {
      organizationId,
      ...(admin
        ? { attempt: { isNot: null } }
        : { workstationId, OR: [{ assignmentId: null }, { assignmentId: { in: own } }] }),
    },
    orderBy: [{ createdAt: 'desc' }, { requestId: 'asc' }, { workstationId: 'asc' }],
    take: windowSize + 1,
    select: jobFields,
  });
  const jobs = requests.slice(0, windowSize).map((r) => jobView(r, admin));
  return { creators, jobs, truncated: truncated || requests.length > windowSize };
}

@Injectable()
export class CollectionWorkspace {
  constructor(private readonly devices: MatrixDevices, private readonly db: PrismaService) {}
  availability(actor: Station) {
    return this.devices.withDevice(actor, async (tx) => {
      const p = await policy(tx, actor.organizationId);
      await scope(tx, p.accountId, actor);
      const a = await tx.matrixSourceAccount.findUniqueOrThrow({ where: { id: p.accountId } });
      const { holds } = await liveSnapshot(tx, p.accountId);
      return { version: 1, keyVersion: a.keyVersion, ...settings(a), holds };
    });
  }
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
  page(
    actor: MatrixSession,
    provider: Provider,
    view: 'creators' | 'works' | 'history',
    query: Body,
  ) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor, true);
      const org = actor.orgId;
      const p = await tx.matrixSourcePolicy.findUnique({
        where: { organizationId: org },
        include: { account: true },
      });
      if (!usable(p) || !(await compatible(tx, p.accountId, provider)))
        fail(403, 'CONFIGURATION_UNAVAILABLE');
      if (view === 'works') return workPage(tx, org, query);
      if (view === 'creators') return creatorPage(tx, org, query);
      return historyPage(tx, org, query);
    });
  }
  save(actor: MatrixSession, provider: Provider, body: Body) {
    return this.db.$transaction(async (tx) => {
      await requireCurrent(tx, actor, true);
      return saveSettings(tx, actor, provider, body);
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
      if (!usable(policy) || mismatch || provider === 'disabled')
        return {
          version: 1,
          provider,
          configuration: !usable(policy) ? 'UNCONFIGURED' : mismatch ? 'MISMATCH' : 'DISABLED',
          creators: [],
          jobs: [],
          alerts: [],
          truncated: false,
          settings: null,
          stats: null,
          account: null,
        };
      const content = await projection(tx, organizationId);
      const sent = { organizationId, state: { notIn: ['READY', 'SUPERSEDED'] } };
      const dispatched = await tx.matrixSourceAttempt.count({ where: sent });
      const estimated = await tx.matrixSourceAttempt.aggregate({
        where: {
          organizationId,
          state: { in: ['PAGE', 'LATE_PAGE'] },
          generation: { endsWith: ':priced' },
        },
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
        settings: await readSettings(tx, policy, provider),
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
