// Self-contained browser init script shared by the Chromium and WebView2 reviews.
// No live device, storage, network or write commands are available here.
export const stationSnapshot = ({
  phase,
  count,
  theme,
  long,
  provider,
  fault,
  catalog,
  schedule,
  uidOnly,
}) => {
  localStorage.setItem('videohub-matrix.ui-theme', theme);
  window.__MATRIX_STATION__ = true;
  window.writes = 0;
  const bound = ['CONNECTED', 'OFFLINE', 'LIMITED', 'CHECKING'].includes(phase);
  const pending = phase === 'PENDING';
  const workstationId = 'station-test';
  const deviceName = long ? 'TEST 工作站 / 设备名 & QA '.repeat(7) : '测试工作站 01';
  const assignments = Array.from({ length: bound ? count : 0 }, (_, i) => ({
    assignmentId: 'assignment-' + String(i + 1).padStart(3, '0') + (long ? '-'.repeat(180) : ''),
    platform: 'douyin',
    creatorUid: uidOnly
      ? '0098765432101234567' + i
      : String(900000 + i).padStart(long ? 128 : 19, '0'),
  }));
  const station = {
    instance: 'ef87eb8e-1f95-4f91-8c1a-fb2c3346f26d',
    stamp: '050b2bc4-a638-449f-87b7-30808db6e1b4',
    phase,
    organizationId: 'matrix-ui-test' + (long ? 'x'.repeat(120) : ''),
    deviceName,
    ...(phase === 'NAMING'
      ? {
          displayName: deviceName,
          machineName: null,
          firstBoundAtUnknown: false,
          displayNameSource: 'AUTO',
          autoApplyAt: null,
          profileRevision: null,
          profileStatus: null,
        }
      : {}),
    workstationId: bound ? workstationId : null,
    code: pending ? '000123' : null,
    expiresAt: pending ? '2099-01-01T00:00:00.000Z' : null,
    revision: bound ? '7' : null,
    assignments,
    retired: 0,
    holds: [],
    lastHeartbeat: bound ? '2026-12-30T00:06:00.000Z' : null,
    events: phase === 'CONNECTED',
    canLogout: bound,
  };
  const creators = assignments.slice(0, 100).map(({ creatorUid: uid, assignmentId }, i) => ({
    uid,
    assignmentId,
    workstationId,
    owner: deviceName,
    sources: [['SEARCH', 'HOT', 'SIMILAR', 'IMPORT'][i % 4]],
    lastSeen: 1798588800000,
    completed: 0,
    nextPosition: { cursor: '0' },
    catalog: {
      displayName:
        (long ? '测试 · 中文 English & 长文本 '.repeat(6) : '测试博主 ') +
        String(i + 1).padStart(2, '0'),
      secUserId: 'source-' + i,
      blocked: false,
      screening: 'PASSED',
      status: 'UNREAD',
      pages: 0,
      items: [],
    },
  }));
  if (uidOnly) {
    for (const creator of creators) delete creator.catalog;
  }
  if (catalog) {
    const first = creators[0];
    first.catalog.status = 'INCOMPLETE';
    first.catalog.pages = 1;
    first.catalog.items = Array.from({ length: 20 }, (_, i) => ({
      workId: String(101000 + i),
      title: i === 2 ? '长标题测试 / Episode & 特殊符号'.repeat(4) : `目录测试作品 ${i + 1}`,
      episode: i ? i + 1 : null,
      mixId: '00001234567890123',
      publishedAt: '2026-12-24T01:02:03.000Z',
      durationMs: 123456,
    }));
  }
  const jobs = creators.map(({ uid }, i) => ({
    id: 'ui-request-' + String(i + 1).padStart(4, '0') + (long ? 'x'.repeat(128) : ''),
    uid,
    endpoint: 'mock.catalog.page',
    state: ['PENDING', 'CONFIRMED', 'FAILED', 'REVIEW'][i % 4],
    fault: [null, null, 'POLICY', 'READ_TIMEOUT'][i % 4],
    createdAt: 1798588800000 - i * 60000,
    estimatedUsdMicros: i % 4 === 1 ? (long ? '9'.repeat(160) : '25000') : null,
  }));
  const collection = {
    version: 1,
    workstationId,
    provider,
    policyVersion: 'test',
    batchId: 'batch-test',
    keyVersion: 'test',
    truncated: false,
    creators,
    jobs,
    settings: { autoCollect: false },
  };
  if (schedule) {
    const checkedAtMs = 1798588800000;
    const flags = { catalogFallback: false, sourceClassification: true, foundationHealth: true };
    collection.local = {
      tracking: [],
      pages: [],
      plan: {
        enabled: false,
        start: 510,
        end: 1200,
        offsetMinutes: 480,
        keyword: null,
        seed: null,
        boards: ['1002'],
        strategy: 'P1',
        freeSlots: 0,
      },
      policySnapshot: {
        schemaVersion: 1,
        revision: '2',
        flags,
        environment: 'DEVELOPMENT',
        capturedAtMs: checkedAtMs,
      },
      health: {
        version: 1,
        checkedAtMs,
        components: Object.fromEntries(
          ['desktop', 'daemon', 'sqlite', 'network', 'server', 'supplier', 'disk'].map((key) => [
            key,
            { checkedAtMs, state: key === 'supplier' ? 'UNKNOWN' : 'HEALTHY' },
          ]),
        ),
      },
    };
  }
  window.__TAURI_INTERNALS__ = {
    invoke: async (name, args) => {
      if (name === 'device_status' && args.action === 'snapshot') return structuredClone(station);
      if (name === 'collection_action' && args.command.action === 'snapshot') {
        if (fault === 'delayed')
          await new Promise((resolve) => {
            window.resolveRead = resolve;
          });
        else if (fault) throw fault;
        return structuredClone(collection);
      }
      window.writes++;
      throw Error('write blocked');
    },
  };
};
