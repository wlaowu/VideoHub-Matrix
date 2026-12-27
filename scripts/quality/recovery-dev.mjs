// Explicitly started Linux development host. No routes in the production API.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { lab, discover, sample, respond } from './collection-lab.mjs';
const desktop = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { createServer } = await import(pathToFileURL(desktop.resolve('vite')));
const originPath = '/__recovery/';
const host = '127.0.0.1';

async function workspace({ station, id, billing, history, packets, until }) {
  const a = await station('WS-01');
  let offline = false,
    fault = 0,
    beat = 0,
    serial = 0,
    active = false,
    holds = [];
  const events = [];
  function note(label) {
    events.unshift({ at: Date.now(), label });
    events.length = Math.min(events.length, 12);
  }
  a.before = (h, res) => {
    for (const list of [history, a.trace]) if (list.length > 512) list.splice(0, 256);
    if (offline && h.route !== 'workstations/register') {
      res.destroy();
      return true;
    }
  };
  a.after = (h) => {
    if (h.value?.recovery) {
      beat = Date.now();
      const next = h.value.recovery.holds;
      if (holds.length && !next.length) note('限制解除，重新核验排队任务');
      holds = next;
    }
    if (h.value?.decision === 'GRANTED') note('服务端批准原单');
    if (h.value?.result === 'ACK')
      note(h.value.billing === 'REVIEW' ? '旧单留证，等待核账' : '服务端确认回执');
  };
  a.serve = (_, res) => {
    const status = fault || 200;
    fault = 0;
    note('模拟采集接口返回 ' + status);
    if (status === 429) res.setHeader('retry-after', '10');
    if (status === 403 || status === 429) res.setHeader('x-ratelimit-scope', 'endpoint');
    respond(res, status, {
      providerRequestId: 'local-' + packets.length,
      items: [sample],
      hasMore: false,
      nextPosition: null,
    });
  };
  async function restart(requests = []) {
    await a.stop();
    a.trace.length = 0;
    beat = 0;
    await a.start({ recoverySync: true, requests });
    if (!offline) await until(() => beat, 'initial snapshot');
  }
  await restart();
  note('工作站已登记，等待采集');
  function snapshot() {
    const jobs = a.read(`SELECT j.id, j.page IS NOT NULL AS done, e.fault, e.reported, e.sent
      FROM jobs j LEFT JOIN executions e ON e.job=j.id ORDER BY j.rowid DESC`);
    return {
      lab: 'matrix-recovery-v1',
      offline,
      beat,
      active,
      holds,
      events,
      jobs,
      packets: packets.length,
    };
  }
  async function act(action) {
    if (active) return false;
    active = true;
    try {
      if (action === 'connect' || action === 'disconnect') {
        offline = action === 'disconnect';
        note(offline ? '已断开模拟网络' : '已接通网络，等待心跳');
      } else if (action === 'restart') {
        if (offline) return false;
        await restart();
        note('已重新打开本地任务库');
      } else if (action === 'balance' && holds.some((h) => h.reason === '402')) {
        await billing.balance(id, 20000000n);
        note('模拟余额复核通过');
      } else if (
        action === 'restore' &&
        ['403', '429'].includes(holds[0]?.reason) &&
        holds[0].until === null
      ) {
        await billing.restore(id, discover.endpoint, holds[0].reason, 'k1');
        note('服务端已复核接口状态');
      } else if (
        ['collect', '402', '403', '429'].includes(action) &&
        !offline &&
        !holds.length &&
        Date.now() - beat < 4000 &&
        !snapshot().jobs.some((j) => !j.done && !j.reported)
      ) {
        const requests = Array.from({ length: action === 'collect' ? 1 : 2 }, () => {
          const requestId = 'DEV-' + String(++serial).padStart(3, '0');
          return { ...discover, requestId, params: { ...discover.params, query: requestId } };
        });
        fault = Number(action) || 0;
        note('载入样例 ' + requests.map((r) => r.requestId).join('、'));
        try {
          await restart(requests);
          await until(
            () =>
              a.job(requests[0].requestId)?.page ||
              (a.read('SELECT reported FROM executions WHERE job=?', requests[0].requestId)[0]
                ?.reported &&
                holds.length),
            'receipt',
          );
        } finally {
          fault = 0;
        }
      } else return false;
      return true;
    } finally {
      active = false;
    }
  }
  return { snapshot, act };
}

export async function runLab(port, ready) {
  const origin = 'http://' + host + ':' + port;
  const { scenario, close } = await lab();
  try {
    await scenario('recovery-dev', async (context) => {
      const { snapshot, act } = await workspace(context);
      const vite = await createServer({
        configFile: fileURLToPath(
          new URL('../../desktop/apps/web/vite.config.ts', import.meta.url),
        ),
        envDir: false,
        server: { host, port, strictPort: true, cors: false, open: false },
        plugins: [
          {
            name: 'matrix-local-recovery',
            configureServer(server) {
              server.middlewares.use(async (req, res, next) => {
                if (!req.url.startsWith(originPath)) return next();
                res.setHeader('cache-control', 'no-store');
                const action = req.url.slice(originPath.length);
                if (
                  req.headers.host !== new URL(origin).host ||
                  (req.headers.origin && req.headers.origin !== origin)
                )
                  return respond(res, 403, {});
                try {
                  if (req.method === 'GET' && action === 'state')
                    return respond(res, 200, snapshot());
                  if (
                    req.method !== 'POST' ||
                    req.headers.origin !== origin ||
                    req.headers['x-matrix-lab'] !== '1'
                  )
                    return respond(res, 403, {});
                  if (!(await act(action))) return respond(res, 409, {});
                  respond(res, 200, snapshot());
                } catch {
                  respond(res, 503, {});
                }
              });
            },
          },
        ],
      });
      try {
        await vite.listen();
        console.log('Matrix · ' + origin + '/#recovery');
        if (ready) await ready(origin);
        else await once(vite.httpServer, 'close');
      } finally {
        await vite.close();
      }
    });
  } finally {
    await close();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await runLab(5398);
