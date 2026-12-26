import assert from 'node:assert/strict';
import test from 'node:test';
import { matrixBoundaryIssues } from './matrix-boundaries.mjs';

const policy = 'libraries/helpers/src/matrix/runtime.ts';
const domain = 'libraries/nestjs-libraries/src/matrix/orders/orders.service.ts';
const api = 'apps/backend/src/matrix/orders.controller.ts';
const worker = 'apps/orchestrator/src/matrix/orders.activity.ts';
const page = 'apps/frontend/src/app/orders/page.tsx';

function rejected(file, source) {
  const issues = matrixBoundaryIssues(file, source);
  assert.equal(issues.length, 1, `${file} should reject ${source}`);
  assert.ok(issues[0].includes(file), issues[0]);
}

test('shared policy rejects Node, Nest, ORM and app dependencies', () => {
  for (const source of [
    "import 'node:fs/promises';",
    "import path = require('path');",
    "import type { Module } from '@nestjs/common';",
    "import { Activity } from 'nestjs-temporal-core';",
    "import '@sentry/nestjs/setup';",
    "type Client = import('@prisma/client').PrismaClient;",
    "export * from '@gitroom/nestjs-libraries/matrix/config';",
    "import '@gitroom/frontend/runtime';",
    "import '../../../nestjs-libraries/src/database/prisma/prisma.service';",
    'const mode = process.env.MODE;',
    "const mode = process['env'].MODE;",
    "const mode = globalThis['process'].env.MODE;",
    'const { env } = process;',
    "const bytes = Buffer.from('policy');",
    'export const local = __dirname;',
  ])
    rejected(policy, source);
});

test('policy can use local functions without matching comments or quoted code', () => {
  const source = `
    // import '@nestjs/common'
    import { parse } from './parse';
    export const message = parse("process.env or require('fs')");
    const task = { process: parse };
    task.process(message);
  `;
  assert.deepEqual(matrixBoundaryIssues(policy, source), []);
});

test('shared server code cannot reach applications, Web or the global Postiz database module', () => {
  rejected(domain, "import '@gitroom/backend/api/api.module';");
  rejected(domain, "export * from '@gitroom/orchestrator/workflows';");
  rejected(domain, "import '@gitroom/react/helpers/variable.context';");
  rejected(domain, "import '../../../../../apps/frontend/src/components/panel';");
  rejected(domain, "import '../../database/prisma/database.module.js';");
  rejected(domain, "require('@gitroom/nestjs-libraries/database/prisma/database.module');");
});

test('external consumers must enter through the domain index', () => {
  rejected(domain, "export { Store } from '../accounts/internal/store';");
  rejected(api, "import('@gitroom/nestjs-libraries/matrix/accounts/store');");
  rejected(worker, "import 'libraries/nestjs-libraries/src/matrix/orders/orders.service';");
  const legal = `
    import './internal/store';
    import '../config';
    import '../accounts';
    export * from '@gitroom/nestjs-libraries/matrix/accounts/index.js';
    import '@gitroom/helpers/matrix/runtime';
  `;
  assert.deepEqual(matrixBoundaryIssues(domain, legal), []);
  for (const file of [api, worker]) {
    assert.deepEqual(
      matrixBoundaryIssues(
        file,
        `
      import '@gitroom/nestjs-libraries/matrix/config';
      import '@gitroom/nestjs-libraries/matrix/orders';
      import './local';
    `,
      ),
      [],
    );
  }
});

test('API and Temporal adapters cannot import another app through aliases or relative paths', () => {
  rejected(api, "import '@gitroom/orchestrator/workflows';");
  rejected(worker, 'import(`../../../backend/src/matrix/orders.controller`);');
  rejected(api, "export * from '@gitroom/frontend/api';");
  rejected(worker, "require.resolve('@gitroom/backend/matrix/orders.controller');");
});

test('Matrix API and Temporal adapters cannot bypass domain services to access storage', () => {
  for (const file of [api, worker]) {
    for (const source of [
      "import { PrismaClient } from '@prisma/client';",
      "export * from '@gitroom/nestjs-libraries/database/prisma/prisma.service';",
      "require('../../../../libraries/nestjs-libraries/src/database/prisma/posts/posts.read.repository');",
      "import('@gitroom/nestjs-libraries/matrix/storage/index.js');",
      "import '@gitroom/nestjs-libraries/matrix/storage';",
    ]) {
      rejected(file, source);
    }
    assert.deepEqual(
      matrixBoundaryIssues(file, "import '@gitroom/nestjs-libraries/matrix/calendar';"),
      [],
    );
  }
});

test('domain services retain local Prisma access and the public storage module', () => {
  const source = `
    import { PrismaService } from '../../database/prisma/prisma.service';
    import { MatrixStorageModule } from '../storage';
  `;
  assert.deepEqual(matrixBoundaryIssues(domain, source), []);
});

test('each diagnostic identifies the file, line and offending dependency', () => {
  const issues = matrixBoundaryIssues(
    api.replaceAll('/', '\\'),
    [
      "import './local';",
      "export * from '@gitroom/orchestrator/matrix';",
      "import('@gitroom/nestjs-libraries/matrix/orders/internal');",
    ].join('\n'),
  );
  assert.equal(issues.length, 2);
  assert.ok(issues[0].includes(`${api}:2`));
  assert.match(issues[0], /@gitroom\/orchestrator\/matrix/);
  assert.ok(issues[1].includes(`${api}:3`));
  assert.match(issues[1], /orders\/internal/);
});

test('Web can use shared policy and existing Postiz DTOs, without importing Matrix server code', () => {
  rejected(page, "import type { Order } from '@gitroom/nestjs-libraries/matrix/orders';");
  rejected(page, "const load = () => import('../../../../backend/src/matrix/orders.controller');");
  rejected(page, "require('@gitroom/orchestrator/matrix/orders.activity');");
  rejected('libraries/react-shared-libraries/src/hook.ts', "import '@gitroom/backend/matrix/api';");
  assert.deepEqual(
    matrixBoundaryIssues(
      page,
      `
    import '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';
    import '@gitroom/helpers/matrix/runtime';
    export default () => <div>process.env.MODE</div>;
  `,
    ),
    [],
  );
  assert.deepEqual(
    matrixBoundaryIssues(
      'apps/backend/src/app.module.ts',
      "import '@gitroom/nestjs-libraries/database/prisma/database.module';",
    ),
    [],
  );
});

const workflow = 'apps/orchestrator/src/matrix/publishing/upload.workflow.ts';

test('Matrix workflows reject direct I/O and runtime Activity imports', () => {
  for (const code of [
    "import { readFile } from 'node:fs/promises';",
    "const http = require('https');",
    "import('axios');",
    "export * from '@gitroom/nestjs-libraries/matrix/calendar';",
    "import { action } from './upload.activity.js';",
    "const fn = await import('./upload.activity');",
    'fetch(url);',
    "globalThis['fetch'](url);",
    'globalThis.fetch(url);',
    'const queue = process.env.QUEUE;',
    "const queue = globalThis['process'].env.QUEUE;",
  ])
    rejected(workflow, code);
});

test('workflow proxies, type imports and domain operations in Activities stay available', () => {
  const code = [
    "import { proxyActivities } from '@temporalio/workflow';",
    "import type { Upload } from './upload.activity';",
    "import { matrixRuntime } from '@gitroom/helpers/matrix/runtime';",
    "const api = proxyActivities<Upload>({ startToCloseTimeout: '10s' });",
    "await api.fetch('metadata'); // process.env and fetch(url) are not calls here",
    "const message = 'fetch(url)';",
  ].join('\n');
  assert.deepEqual(matrixBoundaryIssues(workflow, code), []);
  assert.deepEqual(
    matrixBoundaryIssues(worker, "import '@gitroom/nestjs-libraries/matrix/calendar';"),
    [],
  );
});
