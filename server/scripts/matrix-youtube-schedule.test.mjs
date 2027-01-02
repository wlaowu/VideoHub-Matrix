import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
require('ts-node').register({
  project: fileURLToPath(new URL('../apps/orchestrator/tsconfig.json', import.meta.url)),
  compilerOptions: { strictNullChecks: true, incremental: false },
});
const {
  reconcileSchedule,
} = require('../libraries/nestjs-libraries/src/matrix/publishing/index.ts');

const ref = { matrixId: 'org-a', orderId: 'order-1', revision: 2 };
const at = Date.parse('2026-12-29T20:00:00+08:00');
const instant = new Date(at).toISOString();
const preferences = {
  license: 'creativeCommon',
  embeddable: true,
  publicStatsViewable: false,
  selfDeclaredMadeForKids: false,
};

function fixture(fields = {}) {
  const f = {
    now: at - 60_000,
    writes: [],
    reads: [],
    log: [],
    order: {
      ...ref,
      channelId: 'UC_A',
      videoId: 'vid_1',
      publishAtMs: at,
      phase: 'ready',
      mode: 'active',
      canRead: true,
      canSet: true,
      canCancel: true,
      neverPublic: true,
      assetsReady: true,
      consent: true,
      licenseCoversTarget: true,
      otherPending: false,
      attempt: null,
      ...fields,
    },
    video: {
      id: 'vid_1',
      etag: 'snapshot',
      snippet: { channelId: 'UC_A' },
      status: { ...preferences, privacyStatus: 'private', uploadStatus: 'processed' },
    },
  };
  const store = {
    async load() {
      return structuredClone(f.order);
    },
    async claim(expected, action) {
      if (!f.order || JSON.stringify(expected) !== JSON.stringify(f.order)) return null;
      if (expected.phase !== (action === 'set' ? 'ready' : 'scheduled')) return null;
      f.log.push(action);
      f.order.phase = action === 'set' ? 'setting' : 'cancelling';
      f.order.attempt = 'exec-' + f.log.length;
      return f.order.attempt;
    },
    async abandon(original, attempt) {
      if (
        f.order.attempt === attempt &&
        f.order.matrixId === original.matrixId &&
        f.order.orderId === original.orderId &&
        f.order.phase === (original.phase === 'ready' ? 'setting' : 'cancelling')
      ) {
        f.order.phase = original.phase;
        f.order.attempt = null;
      }
    },
    async record(expected, result) {
      if (JSON.stringify(expected) !== JSON.stringify(f.order)) return false;
      f.log.push(result.kind);
      f.order.phase = result.phase;
      if (!['setting', 'cancelling'].includes(result.phase)) f.order.attempt = null;
      return true;
    },
  };
  const videos = {
    async list(params, options) {
      f.reads.push({ params, options });
      return { data: { items: [structuredClone(f.video)] } };
    },
    async update(params, options) {
      f.writes.push({ params, options });
      assert.ok(['setting', 'cancelling'].includes(f.order.phase));
      const status = params.requestBody.status;
      f.video.status = { ...status, uploadStatus: 'processed' };
      return { data: structuredClone(f.video) };
    },
  };
  f.store = store;
  f.videos = videos;
  f.run = () => reconcileSchedule(ref, store, f.videos, () => f.now);
  return f;
}

test('T64 先登记再设置未来定时，按视频回读。T66 到点只核验', async () => {
  const f = fixture();
  assert.equal((await f.run()).kind, 'scheduled');
  assert.deepEqual(f.log, ['set', 'scheduled']);
  assert.equal(f.reads.length, 2);
  assert.deepEqual(f.reads[0].params.id, ['vid_1']);
  const { params, options } = f.writes[0];
  assert.deepEqual(params, {
    part: ['status'],
    requestBody: {
      id: 'vid_1',
      status: {
        ...preferences,
        privacyStatus: 'private',
        publishAt: instant,
      },
    },
  });
  assert.equal(options.retry, false);
  assert.equal(options.headers['If-Match'], '"snapshot"');
  assert.equal((await f.run()).kind, 'scheduled');
  f.now = at;
  assert.equal((await f.run()).kind, 'scheduled');
  f.video.status.privacyStatus = 'public';
  delete f.video.status.publishAt;
  assert.equal((await f.run()).kind, 'public');
  assert.equal(f.writes.length, 1);
});

function due(fields = {}) {
  const f = fixture({ phase: 'scheduled', ...fields });
  f.video.status.publishAt = instant;
  return f;
}

test('T37/T64 许可需覆盖目标时刻，素材、同意、频道权限缺一不可', async () => {
  for (const fields of [
    { canSet: false },
    { licenseCoversTarget: false },
    { neverPublic: false },
    { assetsReady: false },
    { consent: false },
    { mode: 'paused' },
    { mode: 'withdrawn' },
    { mode: 'emergency' },
  ]) {
    const f = fixture(fields);
    await f.run();
    assert.equal(f.writes.length, 0);
  }
  for (const patch of [
    { uploadStatus: 'uploaded' },
    { privacyStatus: 'unlisted' },
    { license: null },
    { uploadStatus: 'failed' },
    { embeddable: null },
    { selfDeclaredMadeForKids: 'false' },
  ]) {
    const f = fixture();
    Object.assign(f.video.status, patch);
    await f.run();
    assert.equal(f.writes.length, 0);
  }
});

test('T64/T71 过期、跨原单或外部定时不能写。无结果、错视频或频道不伪造成功', async () => {
  const missed = fixture();
  missed.now = at;
  assert.equal((await missed.run()).kind, 'missed');
  assert.equal(missed.writes.length, 0);
  for (const invalid of [
    { revision: 1 },
    { matrixId: 'org-b' },
    { orderId: 'order-2' },
    { videoId: 'a,b' },
    { publishAtMs: NaN },
  ]) {
    const f = fixture(invalid);
    assert.equal((await f.run()).kind, 'stale');
    assert.equal(f.reads.length, 0);
  }
  for (const patch of [{ id: 'other' }, { snippet: { channelId: 'other' } }, { status: null }]) {
    const f = due({ mode: 'emergency' });
    Object.assign(f.video, patch);
    const result = await f.run();
    assert.equal(result.mayPublish, true);
    assert.equal(f.writes.length, 0);
  }
  for (const time of ['invalid', new Date(at + 1000).toISOString()]) {
    const f = due({ mode: 'emergency' });
    f.video.status.publishAt = time;
    assert.equal((await f.run()).kind, 'conflict');
    assert.equal(f.writes.length, 0);
  }
  const other = due({ phase: 'ready', mode: 'emergency' });
  assert.equal((await other.run()).kind, 'conflict');
  assert.equal(other.writes.length, 0);
});

test('T67 普通暂停保留原定时，T68 紧急暂停或撤权只撤销本单，保留其余设置', async () => {
  const paused = due({ mode: 'paused' });
  assert.equal((await paused.run()).kind, 'scheduled');
  assert.equal(paused.writes.length, 0);
  for (const mode of ['emergency', 'withdrawn']) {
    const f = due({ mode, canSet: false, consent: false });
    f.video.status.publishAt = '2026-12-29T20:00:00+08:00';
    assert.equal((await f.run()).kind, 'cancelled');
    assert.deepEqual(f.log, ['cancel', 'cancelAccepted', 'cancelled']);
    assert.deepEqual(f.writes[0].params.requestBody.status, {
      privacyStatus: 'private',
      ...preferences,
    });
    assert.equal((await f.run()).kind, 'cancelled');
    assert.equal(f.writes.length, 1);
  }
});

test('T69 无权或失联仍可能公开，页面不可访问、空结果和撤销回执均不能证明撤销', async () => {
  const disabled = due({ mode: 'withdrawn', canRead: false });
  assert.equal((await disabled.run()).mayPublish, true);
  assert.equal(disabled.reads.length, 0);
  const limited = due({ mode: 'withdrawn', canCancel: false });
  assert.equal((await limited.run()).kind, 'stillScheduled');
  assert.equal(limited.writes.length, 0);
  const failure = async () => {
    throw new Error('sensitive test input');
  };
  for (const list of [
    failure,
    async () => ({ data: { items: [] } }),
    async () => ({ data: { items: [{}, {}] } }),
  ]) {
    const f = due({ mode: 'emergency' });
    f.videos.list = list;
    const result = await f.run();
    assert.equal(result.mayPublish, true);
    assert.equal(f.writes.length, 0);
    assert.doesNotMatch(JSON.stringify(result), /sensitive/);
  }
  const f = due({ mode: 'emergency' });
  let calls = 0;
  f.videos.update = async () => {
    calls++;
    return { data: { id: 'vid_1', status: { privacyStatus: 'private' } } };
  };
  assert.equal((await f.run()).kind, 'stillScheduled');
  assert.equal((await f.run()).mayPublish, true);
  assert.equal(calls, 1);
  delete f.video.status.publishAt;
  assert.equal((await f.run()).kind, 'cancelled');
});

test('T70 定时写入超时，不能以一次私密读取消除未决请求。迟到定时仍需撤销', async () => {
  const f = fixture();
  f.videos.update = async () => {
    f.writes.push('lost');
    throw new Error('timeout');
  };
  assert.equal((await f.run()).kind, 'pending');
  assert.equal((await f.run()).kind, 'pending');
  assert.equal(f.writes.length, 1);
  f.order.mode = 'emergency';
  assert.equal((await f.run()).kind, 'pending');
  f.video.status.publishAt = instant;
  f.videos.update = async () => {
    delete f.video.status.publishAt;
    return { data: structuredClone(f.video) };
  };
  assert.equal((await f.run()).kind, 'cancelled');
});

test('T66/T69 失联期间平台已公开，按原视频记录异常，绝不调用写接口', async () => {
  const f = due({ mode: 'withdrawn' });
  f.now = at + 300_000;
  f.video.status.privacyStatus = 'public';
  delete f.video.status.publishAt;
  assert.equal((await f.run()).kind, 'publicWhileStopped');
  assert.equal(f.order.phase, 'published');
  assert.equal(f.writes.length, 0);
});

test('T64 并发只持有一个执行权。写入后保存失败，重启按原视频核对', async () => {
  const f = fixture();
  await Promise.all([f.run(), f.run(), f.run()]);
  assert.equal(f.writes.length, 1);
  const r = fixture();
  const record = r.store.record;
  r.store.record = async () => {
    throw new Error('test-db');
  };
  await assert.rejects(r.run(), /test-db/);
  r.store.record = record;
  assert.equal((await r.run()).kind, 'scheduled');
  assert.equal(r.writes.length, 1);
});

test('T64/T70 登记期间跨过目标时间、失权或发生改期，旧执行不能发送', async () => {
  for (const edit of [
    (f) => {
      f.now = at;
    },
    (f) => {
      f.order.revision++;
    },
    (f) => {
      f.order.mode = 'paused';
    },
    (f) => {
      f.order.canSet = false;
    },
  ]) {
    const f = fixture();
    const claim = f.store.claim;
    f.store.claim = async (...args) => {
      const ok = await claim(...args);
      edit(f);
      return ok;
    };
    await f.run();
    assert.equal(f.writes.length, 0);
  }
  const f = fixture();
  f.store.claim = async () => {
    throw new Error('test-db');
  };
  await assert.rejects(f.run(), /test-db/);
  assert.equal(f.writes.length, 0);
});

test('T70 登记后确定尚未发出的操作释放执行权，恢复后可再次核对同一原单', async () => {
  for (const action of ['set', 'cancel']) {
    const f = action === 'set' ? fixture() : due({ mode: 'emergency' });
    const initial = f.order.phase;
    const claim = f.store.claim;
    f.store.claim = async (...args) => {
      const attempt = await claim(...args);
      f.order.canCancel = false;
      f.order.canSet = false;
      return attempt;
    };
    await f.run();
    assert.equal(f.writes.length, 0);
    assert.equal(f.order.phase, initial);
    f.order.canCancel = true;
    f.order.canSet = true;
    f.store.claim = claim;
    assert.equal((await f.run()).kind, action === 'set' ? 'scheduled' : 'cancelled');
    assert.equal(f.writes.length, 1);
  }
});

test('T69 撤销超时、另有未决改期或授权撤回未核清时，不得按首次私密回读报已撤', async () => {
  const f = due({ mode: 'emergency' });
  f.videos.update = async () => {
    delete f.video.status.publishAt;
    throw new Error('timeout');
  };
  assert.equal((await f.run()).kind, 'pending');
  assert.equal((await f.run()).mayPublish, true);
  const late = fixture({ phase: 'scheduled', mode: 'withdrawn', otherPending: true });
  assert.equal((await late.run()).kind, 'pending');
  const missing = due({ licenseCoversTarget: false });
  assert.equal((await missing.run()).kind, 'stillScheduled');
  assert.equal(missing.writes.length, 0);
});

test('T64 时间无时区或过于接近公开时刻时，拒绝猜测和危险写入', async () => {
  const late = fixture();
  late.now = at - 1;
  await late.run();
  assert.equal(late.writes.length, 0);
  const f = due({ mode: 'emergency' });
  f.video.status.publishAt = '2026-12-29 12:00:00 GMT';
  assert.equal((await f.run()).kind, 'conflict');
  assert.equal(f.writes.length, 0);
});

test('T66 回读时间不替代平台报告时间，先公开后暂停不记作撤权后公开', async () => {
  const f = fixture({ phase: 'scheduled' });
  f.now = at + 300_000;
  f.video.status.privacyStatus = 'public';
  f.video.snippet.publishedAt = instant;
  const result = await f.run();
  assert.equal(result.observedAtMs, f.now);
  assert.equal(result.reportedPublishedAtMs, at);
  f.order.mode = 'withdrawn';
  assert.equal((await f.run()).kind, 'public');
  assert.equal(f.writes.length, 0);
});

test('T70 请求已发出时撤回，收到迟到结果后同一轮按原单撤销', async () => {
  const f = fixture();
  const update = f.videos.update;
  f.videos.update = async (...args) => {
    const response = await update(...args);
    f.order.mode = 'withdrawn';
    return response;
  };
  assert.equal((await f.run()).kind, 'cancelled');
  assert.deepEqual(f.log, ['set', 'stillScheduled', 'cancel', 'cancelAccepted', 'cancelled']);
  assert.equal(f.writes.length, 2);
});

test('T64/T68 真实 Google SDK 离线构造请求，只有私密写入，撤销省略 publishAt', async () => {
  const { youtube_v3 } = require('googleapis/build/src/apis/youtube/v3');
  const f = fixture();
  const requests = [];
  const auth = {
    async request(opts) {
      requests.push(opts);
      if (opts.method === 'GET') return { data: { items: [structuredClone(f.video)] } };
      f.video.status = { ...opts.data.status, uploadStatus: 'processed' };
      return { data: structuredClone(f.video) };
    },
  };
  f.videos = new youtube_v3.Youtube({ auth }).videos;
  assert.equal((await f.run()).kind, 'scheduled');
  f.order.mode = 'emergency';
  assert.equal((await f.run()).kind, 'cancelled');
  assert.deepEqual(
    requests.map((x) => x.method),
    ['GET', 'PUT', 'GET', 'GET', 'PUT', 'GET'],
  );
  assert.ok(requests.every((x) => x.retry === false && x.timeout > 0));
  assert.equal(requests[1].data.status.publishAt, instant);
  assert.equal(requests[4].data.status.privacyStatus, 'private');
  assert.equal('publishAt' in requests[4].data.status, false);
  assert.equal('containsSyntheticMedia' in requests[4].data.status, false);
});

test('T70 登记后、发出前读库中断，恢复时只释放自己的未发送操作', async () => {
  for (const f of [fixture(), due({ mode: 'withdrawn' })]) {
    const previous = f.order.phase;
    const load = f.store.load;
    let n = 0;
    f.store.load = async (...args) => {
      if (++n === 2) throw new Error('load before send');
      return load(...args);
    };
    await assert.rejects(f.run(), /load before send/);
    assert.equal(f.writes.length, 0);
    assert.equal(f.order.phase, previous);
    await f.run();
    assert.equal(f.writes.length, 1);
  }
});

test('T68 撤销已获正回执，落账短暂出错、回写冲突或已落账丢响应，重查原执行不再发 PUT', async () => {
  for (const failure of ['before', 'after', 'race']) {
    const f = due({ mode: 'emergency' });
    const record = f.store.record;
    let hit = false;
    f.store.record = async (expected, observation) => {
      if (observation.kind === 'cancelAccepted' && !hit) {
        hit = true;
        if (failure === 'race') {
          f.order.canSet = false;
          return false;
        }
        if (failure === 'after') await record(expected, observation);
        throw new Error('store interrupted');
      }
      return record(expected, observation);
    };
    assert.equal((await f.run()).kind, 'cancelled');
    assert.ok(hit);
    assert.equal(f.writes.length, 1);
    assert.deepEqual(f.log, ['cancel', 'cancelAccepted', 'cancelled']);
  }
});

test('T69 撤销正回执持续不能保存，禁止当作撤销成功，禁止重发', async () => {
  const f = due({ mode: 'emergency' });
  const record = f.store.record;
  f.store.record = async () => {
    throw new Error('offline');
  };
  await assert.rejects(f.run(), /offline/);
  f.store.record = record;
  assert.equal((await f.run()).kind, 'pending');
  assert.equal(f.writes.length, 1);
});

test('T71 末检时已换执行号，新执行不能被旧操作释放或覆盖', async () => {
  const f = fixture();
  const claim = f.store.claim;
  f.store.claim = async (...args) => {
    const id = await claim(...args);
    f.order.attempt = 'new-attempt';
    return id;
  };
  await f.run();
  assert.equal(f.writes.length, 0);
  assert.equal(f.order.attempt, 'new-attempt');
  assert.equal(f.order.phase, 'setting');
});

test('T71 改期继承未发出的旧占位时按执行号清除，绝不覆写新时刻和权限', async () => {
  const f = fixture();
  const claim = f.store.claim;
  f.store.claim = async (...args) => {
    const id = await claim(...args);
    f.order.revision++;
    f.order.publishAtMs += 60000;
    f.order.canSet = false;
    return id;
  };
  assert.equal((await f.run()).kind, 'stale');
  assert.equal(f.order.revision, 3);
  assert.equal(f.order.publishAtMs, at + 60000);
  assert.equal(f.order.canSet, false);
  assert.equal(f.order.attempt, null);
  assert.equal(f.order.phase, 'ready');
  assert.equal(f.writes.length, 0);
});

test('T64/T70 预检时丢失权限和状态回读短暂不可用，仅对证据完整的原单发一次更新', async () => {
  const f = fixture();
  const list = f.videos.list;
  f.videos.list = async (...args) => {
    if (f.writes.length === 1) throw new Error('offline');
    return list(...args);
  };
  assert.equal((await f.run()).kind, 'pending');
  assert.equal(f.writes.length, 1);
  const recovered = fixture(structuredClone(f.order));
  recovered.video = structuredClone(f.video);
  assert.equal((await recovered.run()).kind, 'scheduled');
  assert.equal(recovered.writes.length, 0);
  f.order.canRead = false;
  assert.equal((await f.run()).kind, 'pending');
  assert.equal(f.writes.length, 1);
});

test('T64 新版本不继承旧的时刻，不能仅凭同频道同视频下发请求', async () => {
  const f = fixture();
  const claim = f.store.claim;
  f.store.claim = async (...args) => {
    const id = await claim(...args);
    f.order.publishAtMs += 60000;
    return id;
  };
  assert.equal((await f.run()).kind, 'stale');
  assert.equal(f.writes.length, 0);
});

test('T68 Google SDK 在隔离单次鉴权传输里遇到 401，保持待核对，不重发 PUT', async () => {
  const { youtube_v3 } = require('googleapis/build/src/apis/youtube/v3');
  const f = due({ mode: 'emergency' });
  const requests = [];
  const auth = {
    async request(options) {
      requests.push(options.method);
      if (options.method === 'GET') return { data: { items: [structuredClone(f.video)] } };
      throw Object.assign(new Error('not authorized'), { response: { status: 401 } });
    },
  };
  f.videos = new youtube_v3.Youtube({ auth }).videos;
  assert.equal((await f.run()).kind, 'stillScheduled');
  assert.equal((await f.run()).kind, 'stillScheduled');
  assert.deepEqual(requests, ['GET', 'PUT', 'GET', 'GET']);
});
