import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import test from 'node:test';
import { Connection } from '@temporalio/client';
import { bundleWorkflowCode, DefaultLogger } from '@temporalio/worker';
import {
  TEMPORAL_MODULE_OPTIONS,
  TemporalDiscoveryService,
  TemporalModule,
} from 'nestjs-temporal-core';

const require = createRequire(new URL('../apps/orchestrator/dist/index.js', import.meta.url));
const connection = { address: '127.0.0.1:7233', namespace: 'matrix-offline' };

function loadOrchestrator(t) {
  t.mock.property(process, 'env', {
    TEMPORAL_ADDRESS: connection.address,
    TEMPORAL_NAMESPACE: connection.namespace,
    RUN_CRON: 'true',
    EXCLUDE_QUEUE: 'matrix-main',
  });
  // 拦在模块执行之前，避免回归时触发旧数据库、平台或队列的初始化。
  const guard = registerHooks({
    load(url, context, next) {
      assert.doesNotMatch(url, /\/orchestrator\/src\/(activities|workflows)\//);
      assert.doesNotMatch(url, /\/nestjs-libraries\/src\/(database|videos|integrations)\//);
      return next(url, context);
    },
  });
  t.after(() => guard.deregister());
  return require('./apps/orchestrator/src/app.module.js').AppModule;
}

function temporalOptions(module) {
  assert.equal(module.module, TemporalModule);
  return module.providers.find((entry) => entry.provide === TEMPORAL_MODULE_OPTIONS).useValue;
}

test('Matrix 编排只监听专用队列，API 只使用客户端', (t) => {
  const app = loadOrchestrator(t);
  const imports = Reflect.getMetadata('imports', app);
  assert.equal(imports.length, 1);
  const worker = temporalOptions(imports[0]);
  assert.equal(worker.taskQueue, 'matrix-main');
  assert.equal(worker.workers, undefined);
  assert.equal(worker.worker.autoStart, true);
  assert.deepEqual(worker.connection, connection);
  const {
    matrixTemporalModule,
  } = require('./libraries/nestjs-libraries/src/temporal/matrix.module.js');
  const client = temporalOptions(matrixTemporalModule(false));
  assert.equal(client.taskQueue, 'matrix-main');
  assert.deepEqual(client.connection, connection);
  assert.equal(client.worker, undefined);
  assert.equal(client.workers, undefined);
  assert.throws(() => matrixTemporalModule(true, worker.worker.workflowsPath, []));
});

test('Temporal 可独立打包唯一探针，探针只调用同队列的就绪活动', async (t) => {
  const app = loadOrchestrator(t);
  const options = temporalOptions(Reflect.getMetadata('imports', app)[0]);
  const { activityClasses, workflowsPath } = options.worker;
  const providers = Reflect.getMetadata('providers', app);
  assert.deepEqual(providers, activityClasses);
  assert.equal(providers.length, 1);
  const discovery = new TemporalDiscoveryService(
    {
      getProviders: () => providers.map((metatype) => ({ metatype, instance: new metatype() })),
      getControllers: () => [],
    },
    undefined,
    options,
    { activityClasses },
  );
  await discovery.onModuleInit();
  assert.deepEqual(discovery.getActivityNames(), ['matrixReadiness']);
  await bundleWorkflowCode({ workflowsPath, logger: new DefaultLogger('ERROR') });

  // 只替换 Temporal 派发边界，离线执行扫描到的实际活动。
  const activity = t.mock.fn(discovery.getActivity('matrixReadiness'));
  const sdk = require.cache[require.resolve('@temporalio/workflow')];
  t.mock.property(sdk, 'exports', {
    proxyActivities({ taskQueue }) {
      assert.equal(taskQueue ?? options.taskQueue, 'matrix-main');
      return { matrixReadiness: activity };
    },
  });
  const workflows = require(workflowsPath);
  assert.deepEqual(Object.keys(workflows), ['matrixReadinessWorkflow']);
  assert.deepEqual(await workflows.matrixReadinessWorkflow(), {
    protocolVersion: 1,
    providers: ['youtube'],
  });
  assert.equal(activity.mock.callCount(), 1);
});

test('编排健康检查只读指定命名空间，异常时关闭连接且不回显错误', async (t) => {
  const app = loadOrchestrator(t);
  const [Health] = Reflect.getMetadata('controllers', app);
  const health = new Health();
  assert.equal(Reflect.getMetadata('path', Health), 'health');
  assert.equal(Reflect.getMetadata('path', health.getHealthStatus), '/status');
  const close = t.mock.fn(async () => {});
  const describeNamespace = t.mock.fn(async () => {});
  const connect = t.mock.method(Connection, 'connect', async () => ({
    close,
    withDeadline: (_, action) => action(),
    workflowService: { describeNamespace },
  }));
  const request = () =>
    health.getHealthStatus({ status: (code) => ({ json: (body) => ({ code, body }) }) });
  assert.deepEqual(await request(), { code: 200, body: { status: 'ok' } });
  assert.equal(connect.mock.calls[0].arguments[0].address, connection.address);
  assert.deepEqual(describeNamespace.mock.calls[0].arguments, [
    { namespace: connection.namespace },
  ]);
  describeNamespace.mock.mockImplementation(async () => {
    throw new Error('offline');
  });
  assert.deepEqual(await request(), { code: 500, body: { status: 'error' } });
  assert.equal(close.mock.callCount(), 2);
});
