import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import test from 'node:test';

const require = createRequire(import.meta.url);
const dist = '../apps/backend/dist/';
const core = dist + 'libraries/nestjs-libraries/src/';
const env = {
  TEMPORAL_NAMESPACE: 'matrix-test',
  TEMPORAL_ADDRESS: '127.0.0.1:7233',
  FRONTEND_URL: 'http://127.0.0.1:4200',
  NOT_SECURED: 'true',
  REDIS_URL: 'redis://127.0.0.1:6379',
  DATABASE_URL: 'postgresql://localhost/matrix_test',
  JWT_SECRET: randomBytes(32).toString('hex'),
  RUN_CRON: 'true',
  MCP_ONLY: 'true',
  HIDDEN_PROVIDERS: 'youtube',
};
Object.assign(process.env, env);

test('API 启动不加载上游全局业务、自动任务、支付、AI 和跨平台注册表', () => {
  const forbidden =
    /\/(database\.module|infinite\.workflow\.register|integration\.manager|public\.api\.module|start\.mcp|stripe\.service|payment\.service|agent\.module|automation\.service|openai\.service|chat\.module|video\.module|email\.service|track\.service)\.js$/;
  const hooks = registerHooks({
    load(url, context, next) {
      assert.doesNotMatch(url, forbidden);
      return next(url, context);
    },
  });
  try {
    const { AppModule } = require(dist + 'apps/backend/src/app.module.js');
    assert.ok(AppModule);
  } finally {
    hooks.deregister();
  }
});

test('配置错误在连接前终止，错误信息不包含输入值，不能退回默认任务空间或模拟 Redis', () => {
  const { getMatrixConfig, getApiConfig } = require(core + 'matrix/config.js');
  assert.equal(getMatrixConfig(env).temporal.namespace, 'matrix-test');
  assert.equal(getApiConfig(env).port, 3000);
  assert.equal(
    getApiConfig({ ...env, NOT_SECURED: 'false', FRONTEND_URL: 'https://example.test/' }).secure,
    true,
  );
  for (const [key, value] of Object.entries({
    TEMPORAL_NAMESPACE: 'default',
    TEMPORAL_ADDRESS: '',
    TEMPORAL_TLS: 'no',
    ORCHESTRATOR_PORT: '65536',
  })) {
    assert.throws(() => getMatrixConfig({ ...env, [key]: value }), new RegExp(key));
  }
  for (const [key, value] of Object.entries({
    DATABASE_URL: 'file:/a',
    REDIS_URL: '',
    JWT_SECRET: '',
    PORT: '4200local',
    FRONTEND_URL: 'https://example.test/path',
    NOT_SECURED: 'yes',
  })) {
    assert.throws(() => getApiConfig({ ...env, [key]: value }), new RegExp(key));
  }
  assert.throws(
    () => getApiConfig({ ...env, REDIS_URL: 'redacted-test-secret' }),
    (e) => !String(e).includes('redacted-test-secret'),
  );
});

test('Temporal 端口按数值校验，拒绝多位零，保留 IPv6 与合法边界', () => {
  const { getMatrixConfig } = require(core + 'matrix/config.js');
  const parse = (address) =>
    getMatrixConfig({ ...env, TEMPORAL_ADDRESS: address }).temporal.address;
  for (const address of ['worker:1', '[::1]:7233', 'worker:65535']) {
    assert.equal(parse(address), address);
  }
  for (const address of ['worker:0', 'worker:00', '[::1]:00000', 'worker:65536']) {
    assert.throws(
      () => parse(address),
      /^Error: Invalid or missing Matrix configuration: TEMPORAL_ADDRESS$/,
    );
  }
});

test('平台只接受明确列入 Matrix 的 YouTube，旧环境变量不能扩大运行范围', () => {
  const { isMatrixProvider, matrixRuntime } = require(dist +
    'libraries/helpers/src/matrix/runtime.js');
  assert.ok(isMatrixProvider('youtube'));
  for (const id of ['youtube-other', 'x', 'tiktok', '', '*', 'YOUTUBE'])
    assert.equal(isMatrixProvider(id), false);
  assert.throws(() => matrixRuntime.providers.push('x'));
});

test('服务端产物不携带上游业务注册入口或旧队列', () => {
  for (const path of [
    'backend/dist/apps/backend/src/public-api/public.api.module.js',
    'backend/dist/libraries/nestjs-libraries/src/database/prisma/database.module.js',
    'backend/dist/libraries/nestjs-libraries/src/integrations/integration.manager.js',
    'orchestrator/dist/apps/orchestrator/src/workflows/index.js',
    'orchestrator/dist/apps/orchestrator/src/activities/post.activity.js',
  ]) {
    assert.equal(existsSync(new URL('../apps/' + path, import.meta.url)), false, path);
  }
});
