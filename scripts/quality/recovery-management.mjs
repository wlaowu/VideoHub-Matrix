// Local control plane. No credentials, API paths or organization IDs from a browser.
import { domain } from '../../server/scripts/matrix-collection.fixture.mjs';
export function requireInput(ok, status = 400) {
  if (!ok) throw Object.assign(Error('invalid operation'), { status });
}
export function shape(body, keys) {
  requireInput(
    body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      Object.keys(body).length === keys.length &&
      keys.every((k) => Object.hasOwn(body, k)),
  );
}
export function validUid(uid) {
  requireInput(typeof uid === 'string' && /^[0-9]{1,256}$/.test(uid));
}
function amount(value) {
  requireInput(typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value));
  requireInput(BigInt(value) <= 9223372036854775807n);
  return BigInt(value);
}
const rate = (value) => Number.isInteger(value) && value > 0 && value <= 2147483647;

export function management({ db, id, billing, devices }, stations, note) {
  const stationName = (key) => stations.find((s) => s.actor.workstationId === key)?.name;
  async function creators(jobs) {
    const where = { organizationId: id };
    // A transfer and a confirmed page must not be combined from different snapshots.
    const [known, owners, hits, views] = await db.$transaction(
      (tx) =>
        Promise.all([
          tx.matrixSourceCreator.findMany({ where, orderBy: { lastSeen: 'desc' } }),
          tx.matrixAssignment.findMany({ where: { ...where, releasedAt: null } }),
          tx.matrixCreatorSource.findMany({ where, select: { creatorUid: true, source: true } }),
          domain('collection').catalogSnapshot(tx, id),
        ]),
      { isolationLevel: 'RepeatableRead' },
    );
    const catalogs = new Map(views.map(({ uid, catalog }) => [uid, catalog]));
    const byUid = new Map(owners.map((r) => [r.creatorUid, r]));
    return known.map(({ creatorUid: uid, lastSeen }) => {
      const row = byUid.get(uid);
      return {
        uid,
        ...(catalogs.has(uid) ? { catalog: catalogs.get(uid) } : {}),
        owner: row ? stationName(row.workstationId) : null,
        assignmentId: row?.assignmentId ?? null,
        sources: [...new Set(hits.filter((h) => h.creatorUid === uid).map((h) => h.source))],
        lastSeen: lastSeen.getTime(),
        completed: jobs.filter((j) => j.uid === uid && j.done).length,
      };
    });
  }
  async function finance() {
    const [account, rows] = await db.$transaction([
      db.matrixSourceAccount.findUniqueOrThrow({ where: { id } }),
      db.matrixSourceAttempt.findMany({
        where: { organizationId: id, accountId: id },
        orderBy: { createdAt: 'desc' },
        include: { request: { select: { order: { select: { endpoint: true } } } } },
      }),
    ]);
    const day = domain('recovery').recoveryDay(new Date());
    const total = (key) =>
      rows
        .reduce((sum, r) => (r.budgetDate.startsWith(key) ? sum + r.occupied : sum), 0n)
        .toString();
    const { daily, monthly, accountRate, endpointRate, paused, keyVersion, balance } = account;
    return {
      finance: {
        daily: daily?.toString() ?? null,
        monthly: monthly?.toString() ?? null,
        accountRate,
        endpointRate,
        paused,
        keyVersion,
        balance: balance?.toString() ?? null,
        today: total(day),
        month: total(day.slice(0, 7)),
      },
      orders: rows.map((r) => ({
        station: stationName(r.workstationId),
        requestId: r.requestId,
        endpoint: r.request.order.endpoint,
        orderId: r.orderId,
        executionId: r.executionId,
        reserved: String(r.reserved),
        estimate: r.estimate?.toString() ?? null,
        actual: r.actual?.toString() ?? null,
        state: r.state,
        createdAt: r.createdAt.getTime(),
      })),
    };
  }
  async function execute(action, body) {
    const target = stations.find((s) => s.name === body.station);
    switch (action) {
      case 'disable':
      case 'enable': {
        shape(body, ['station']);
        requireInput(target);
        requireInput(target.disabled === (action === 'enable'), 409);
        await devices[action](id, target.actor.workstationId);
        target.disabled = action === 'disable';
        target.preview = null;
        target.beat = 0;
        if (target.disabled) await target.stop();
        else {
          target.offline = false;
          await target.restart();
        }
        return note(
          target.name + (target.disabled ? ' 已禁用，原归属已释放' : ' 已启用并重新登记'),
        );
      }
      case 'transfer': {
        shape(body, ['station', 'uid', 'assignmentId']);
        validUid(body.uid);
        requireInput(
          target && typeof body.assignmentId === 'string' && body.assignmentId.length > 0,
        );
        requireInput(!target.disabled, 409);
        const key = { platform: 'douyin', creatorUid: body.uid };
        const current = await db.matrixAssignment.findFirst({
          where: { organizationId: id, ...key, releasedAt: null },
        });
        requireInput(
          current &&
            current.assignmentId === body.assignmentId &&
            current.workstationId !== target.actor.workstationId,
          409,
        );
        await devices.assign(id, key, target.actor.workstationId, body.assignmentId);
        return note('博主 ' + body.uid + ' 已转移至 ' + target.name);
      }
      case 'policy': {
        shape(body, ['daily', 'monthly', 'accountRate', 'endpointRate', 'paused']);
        const { accountRate, endpointRate, paused } = body;
        requireInput(rate(accountRate) && rate(endpointRate) && typeof paused === 'boolean');
        const daily = body.daily === null ? null : amount(body.daily);
        const monthly = body.monthly === null ? null : amount(body.monthly);
        await db.matrixSourceAccount.update({
          where: { id },
          data: { daily, monthly, accountRate, endpointRate, paused },
        });
        return note('共享预算与限流设置已更新');
      }
      case 'charge': {
        shape(body, ['executionId', 'evidence', 'amount']);
        const { executionId, evidence } = body;
        requireInput(
          typeof executionId === 'string' &&
            typeof evidence === 'string' &&
            /^[A-Za-z0-9_.-]{1,256}$/.test(evidence),
        );
        const row = await db.matrixSourceAttempt.findFirst({
          where: { organizationId: id, accountId: id, executionId },
        });
        requireInput(row && ['REVIEW', 'PAGE'].includes(row.state), 409);
        const result = await billing.charge(id, executionId, evidence, amount(body.amount));
        requireInput(result.code === 'RECORDED', 409);
        return note(row.requestId + ' 已按模拟凭证核账');
      }
      default:
        requireInput(false);
    }
  }
  return { creators, finance, execute };
}
