import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { assigned, claim, discover, sample, respond } from './collection-lab.mjs';
import { management, requireInput, shape, validUid } from './recovery-management.mjs';
import { catalogOperations, catalogEndpoint, mockCatalog } from './recovery-catalog.mjs';
import { domain } from '../../server/scripts/matrix-collection.fixture.mjs';

function localJobs(s) {
  return s
    .read(
      `SELECT j.id, j.page IS NOT NULL AS done, e.fault, e.reported, e.sent, e.id AS execution,
    json_extract(j.intent,'$.endpoint') AS endpoint, json_extract(j.intent,'$.params.creatorUid') AS uid,
    json_extract(j.position,'$.cursor') AS cursor, json_extract(j.intent,'$.params.query') AS query
    FROM jobs j LEFT JOIN executions e ON e.job=j.id AND e.attempt=(
      SELECT MAX(x.attempt) FROM executions x WHERE x.job=j.id)
    ORDER BY j.rowid DESC`,
    )
    .map((row) => ({ ...row, station: s.name }));
}

// Only synthetic discovery data. A repeated query keeps the same UID and page.
function page(packet) {
  const { creatorUid, query } = packet.params;
  if (creatorUid) return [{ workId: creatorUid }];
  if (!query.includes(':')) return [sample];
  const source = query.split(':', 1)[0];
  const uid = BigInt(
    '0x' + createHash('sha256').update(query).digest('hex').slice(0, 16),
  ).toString();
  return [{ ...sample, creatorUid: uid, source }];
}

export async function workspace(context, profile) {
  const { station, id, db, billing, history, packets, until, call } = context;
  const file = profile && join(profile, 'preferences.json');
  const prefs =
    file && existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8'))
      : { events: [], settings: {} };
  function save() {
    if (!file) return;
    writeFileSync(file + '.tmp', JSON.stringify(prefs), { mode: 0o600 });
    renameSync(file + '.tmp', file);
  }
  function note(label, name) {
    prefs.events.unshift({ at: Date.now(), label, station: name });
    prefs.events.length = Math.min(prefs.events.length, 100);
    save();
    return label;
  }
  let active = false;
  const stations = [];
  for (const name of ['WS-01', 'WS-02']) {
    const s = await station(name);
    const existing = await db.matrixWorkstation.findFirst({
      where: { organizationId: id, identityRef: name },
    });
    Object.assign(s, {
      name,
      disabled: !!existing?.disabledAt,
      offline: false,
      beat: 0,
      holds: [],
      fault: null,
    });
    if (existing) s.actor.workstationId = existing.id;
    s.settings = prefs.settings[name] ??= { autoCollect: false };
    s.note = (label) => note(label, name);
    s.before = (h, res) => {
      for (const list of [history, s.trace]) if (list.length > 512) list.splice(0, 256);
      if (s.offline) {
        res.destroy();
        return true;
      }
    };
    s.after = (h) => {
      if (h.value?.recovery) {
        s.beat = Date.now();
        const next = h.value.recovery.holds;
        if (s.holds.length && !next.length) s.note('限制解除，重新核验排队任务');
        s.holds = next;
      }
      if (h.status === 409 && h.value?.code === 'CATALOG_NO_PROGRESS')
        s.note('整页作品重复，已停止该博主的分页，目录未读完');
      if (h.status === 409 && h.value?.code === 'IDENTITY_CONFLICT')
        s.note('博主或作品归属冲突，相关原单等待核对');
      if (h.value?.decision === 'GRANTED') s.note('服务端批准原单');
      if (h.value?.result === 'ACK')
        s.note(h.value.billing === 'REVIEW' ? '旧单留证，等待核账' : '服务端确认回执');
    };
    s.serve = (packet, res) => {
      const inject = s.fault && s.fault.query === packet.params.query;
      const status = inject ? s.fault.status : 200;
      if (inject) s.fault = null;
      s.note('模拟采集接口返回 ' + status);
      if (status === 429) res.setHeader('retry-after', '10');
      if (status === 403 || status === 429) res.setHeader('x-ratelimit-scope', 'endpoint');
      respond(res, status, {
        providerRequestId: 'local-' + packet.executionId,
        ...(mockCatalog(packet) ?? { items: page(packet), hasMore: false, nextPosition: null }),
      });
    };
    s.restart = async (requests = [], owner) => {
      await s.stop();
      s.trace.length = 0;
      s.beat = 0;
      await s.start({ recoverySync: true, requests, claim: owner });
      await until(() => s.beat, 'station heartbeat');
    };
    if (!s.disabled) await s.restart();
    stations.push(s);
  }
  const control = management(context, stations, note);
  const allJobs = () =>
    stations.flatMap(localJobs).sort((a, b) => Number(b.id.slice(4)) - Number(a.id.slice(4)));
  let serial = Math.max(0, ...allJobs().map((row) => Number(row.id.slice(4))));
  const baseCounts = new Map(
    stations.map((s) => [
      s,
      (s.read('SELECT COUNT(*) AS n FROM executions WHERE sent=1')[0]?.n ?? 0) - s.packets.length,
    ]),
  );
  const count = (s) => baseCounts.get(s) + s.packets.length;
  const session = (name) => {
    const s = stations.find((x) => x.name === name);
    requireInput(s);
    return s;
  };
  const healthy = (s) => !s.disabled && !s.offline && Date.now() - s.beat < 4500;
  const currentHolds = async () =>
    db.$transaction((tx) => domain('collection').recoverySnapshot(tx, id));
  async function snapshot(name, admin = false) {
    const s = session(name);
    const jobs = allJobs();
    const list = s.disabled && !admin ? [] : await control.creators(jobs);
    // A fault can be accounted for without ever becoming a successful media page.
    const settled = new Set(
      (
        await db.matrixSourceAttempt.findMany({
          where: {
            organizationId: id,
            actual: { not: null },
            ...(admin ? {} : { workstationId: s.actor.workstationId }),
          },
          select: { executionId: true },
        })
      ).map((r) => r.executionId),
    );
    const current =
      !admin &&
      healthy(s) &&
      s.preview &&
      list.find(
        (row) => row.uid === s.preview.uid && row.catalog?.secUserId === s.preview.secUserId,
      );
    const preview = current
      ? {
          uid: current.uid,
          secUserId: current.catalog.secUserId,
          displayName: current.catalog.displayName,
          blocked: current.catalog.blocked,
        }
      : null;
    const stationViews = stations.map((w) => ({
      name: w.name,
      disabled: w.disabled,
      offline: w.offline || w.disabled,
      beat: w.beat,
      creators: list.filter((row) => row.owner === w.name).length,
    }));
    return {
      lab: 'matrix-recovery-v1',
      station: s.name,
      stations: stationViews,
      offline: s.offline || s.disabled,
      beat: s.beat,
      active,
      settings: s.settings,
      packets: admin ? stations.reduce((sum, w) => sum + count(w), 0) : count(s),
      holds: admin ? (await currentHolds()).holds : s.holds,
      events: prefs.events.filter((e) => admin || !e.station || e.station === name),
      jobs: jobs
        .filter((j) => admin || j.station === name)
        .map(({ query, execution, ...row }) => ({
          ...row,
          cursor: row.endpoint === catalogEndpoint ? null : row.cursor,
          settled: settled.has(execution),
        })),
      creators: list.map((row) =>
        !admin && row.owner !== name ? { ...row, assignmentId: null } : row,
      ),
      ...(admin ? await control.finance() : { preview }),
    };
  }
  const nextId = () => 'DEV-' + String(++serial).padStart(3, '0');
  const catalogs = catalogOperations(context, nextId, enqueue);
  async function enqueue(s, requests, fault = 0, owner, target = requests[0].requestId) {
    const endpoint = requests[0].endpoint;
    const { holds } = await currentHolds();
    requireInput(
      healthy(s) && !holds.some((h) => h.scope === 'account' || h.scope === endpoint),
      409,
    );
    s.fault = fault ? { status: fault, query: requests[0].params.query } : null;
    const first = target;
    s.note('载入样例 ' + requests.map((r) => r.requestId).join('、'));
    try {
      await s.restart(requests, owner);
      await until(
        () =>
          s.job(first)?.page ||
          s.read('SELECT reported FROM executions WHERE job=?', first)[0]?.reported ||
          s.trace.some(
            (h) =>
              requests.some((req) => req.requestId === h.body?.requestId) &&
              ((h.route === 'collection/authorize' &&
                (h.status >= 400 ||
                  ['WAIT', 'HOLD', 'REVIEW', 'PAUSED'].includes(h.value?.decision))) ||
                (h.route === 'collection/receipts' && h.status >= 400)),
          ),
        'receipt',
      );
      return s.job(first)?.page ? '已确认采集回执' : '已记录原单，请查看任务状态';
    } finally {
      s.fault = null;
    }
  }
  async function collectCreator(s, uid, assignmentId) {
    validUid(uid);
    requireInput(typeof assignmentId === 'string' && assignmentId.length > 0);
    const sync = await call(s.actor, 'workstations/sync', { version: 1, assignmentId }, 0);
    requireInput(sync.status === 200 && sync.value.assignment?.creatorUid === uid, 409);
    const message = await catalogs.collect(s, uid, assignmentId, { ...claim, creatorUid: uid });
    if (message !== undefined) return message;
    if (localJobs(s).some((j) => j.uid === uid)) return '此博主已有采集记录，未重复请求';
    return enqueue(
      s,
      [
        {
          ...assigned,
          requestId: nextId(),
          assignmentId,
          params: { ...assigned.params, creatorUid: uid },
        },
      ],
      0,
      { ...claim, creatorUid: uid },
    );
  }
  async function act(name, action, body, admin = false) {
    const s = session(name);
    requireInput(!active, 409);
    active = true;
    try {
      if (action === 'balance' || action === 'restore') {
        shape(body, []);
        const { holds } = await currentHolds();
        if (action === 'balance') {
          requireInput(
            holds.some((h) => h.reason === '402'),
            409,
          );
          await billing.balance(id, 20000000n);
          return note('模拟余额复核通过');
        }
        const h = holds.find((h) => ['403', '429'].includes(h.reason) && !h.until);
        requireInput(h, 409);
        await billing.restore(id, h.scope, h.reason, 'k1');
        return note('服务端已复核接口状态');
      }
      if (admin) return await control.execute(action, body);
      requireInput(
        [
          'settings',
          'claim',
          'collectCreator',
          'previewCreator',
          'search',
          'collect',
          'restart',
          'connect',
          'disconnect',
          '402',
          '403',
          '429',
        ].includes(action),
        403,
      );
      requireInput(!s.disabled, 409);
      s.preview = null;
      if (action === 'connect' || action === 'disconnect') {
        shape(body, []);
        s.offline = action === 'disconnect';
        return s.note(s.offline ? '已断开模拟网络' : '已接通网络，等待心跳');
      }
      if (action === 'settings') {
        shape(body, ['autoCollect']);
        requireInput(typeof body.autoCollect === 'boolean');
        s.settings.autoCollect = body.autoCollect;
        return s.note('本机采集设置已保存');
      }
      requireInput(healthy(s), 409);
      if (action === 'previewCreator') {
        shape(body, ['secUserId']);
        return await catalogs.preview(s, body.secUserId);
      }
      if (action === 'claim') {
        shape(body, ['uid']);
        validUid(body.uid);
        const { batchId } = await db.matrixSourcePolicy.findUniqueOrThrow({
          where: { organizationId: id },
          select: { batchId: true },
        });
        const key = { ...claim, batchId, creatorUid: body.uid };
        const previous = await call(s.actor, 'creators/lookup', {
          version: 1,
          creators: [{ platform: key.platform, creatorUid: body.uid }],
        });
        const { status, value: result } = await call(s.actor, 'creators/claim', key, 0);
        requireInput(status === 200, status);
        if (result.result === 'OWNED_ELSEWHERE') {
          const owner = stations.find((w) => w.actor.workstationId === result.workstationId);
          return s.note('博主已归属 ' + owner.name + '，未重复采集');
        }
        if (previous.creators[0].state === 'OWNED_HERE') return s.note('博主已在本机，未重复采集');
        s.note('已添加博主 ' + body.uid);
        if (s.settings.autoCollect) {
          try {
            return await collectCreator(s, body.uid, result.assignment.assignmentId);
          } catch (e) {
            if (e.status !== 409) throw e;
            return s.note('已添加博主，采集受限，请核对当前权限与预算');
          }
        }
        return '已添加到我的博主';
      }
      if (action === 'collectCreator') {
        shape(body, ['uid', 'assignmentId']);
        return await collectCreator(s, body.uid, body.assignmentId);
      }
      if (action === 'search') {
        shape(body, ['source', 'query']);
        requireInput(
          ['HOT', 'SEARCH', 'SIMILAR'].includes(body.source) &&
            typeof body.query === 'string' &&
            Buffer.byteLength(body.query) <= 256 &&
            !/[\x00-\x1F]/.test(body.query) &&
            (body.source === 'HOT' || body.query.trim()),
        );
        const raw = body.query.trim() || '榜单';
        const query =
          body.source +
          ':' +
          (Buffer.byteLength(raw) > 248 ? createHash('sha256').update(raw).digest('hex') : raw);
        if (localJobs(s).some((j) => j.query === query)) return '已查询过该条件，保留原单';
        return await enqueue(s, [
          { ...discover, requestId: nextId(), params: { ...discover.params, query } },
        ]);
      }
      shape(body, []);
      if (action === 'restart') {
        await s.restart();
        return s.note('已重新打开本地任务库');
      }
      const requests = Array.from({ length: action === 'collect' ? 1 : 2 }, () => {
        const requestId = nextId();
        return { ...discover, requestId, params: { ...discover.params, query: requestId } };
      });
      return await enqueue(s, requests, Number(action) || 0);
    } finally {
      active = false;
    }
  }
  return { snapshot, act };
}
